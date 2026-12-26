/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.manager.service.delivery;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Append-only deployment history, scoped independently of telemetry and catalog availability. */
@Service
@RequiredArgsConstructor
public class DeploymentHistory {
    private static final String FIELDS = """
            event_id, event_source, event_time, service_name, service_namespace, environment, service_version,
            event_status, is_rollback, repository_url, commit_sha, pull_request, pipeline_id,
            run_url, job_url, deployment_url, artifact
            """;
    private static final String SELECT = "SELECT " + FIELDS + " FROM hzb_deployment_event ";
    private static final String ORDER = " ORDER BY event_time DESC, event_source, event_id";
    private static final RowMapper<DeploymentEvent> EVENT = (row, index) -> new DeploymentEvent(
            row.getString("event_id"), row.getString("event_source"), row.getLong("event_time"),
            row.getString("service_name"), row.getString("service_namespace"), row.getString("environment"),
            row.getString("service_version"), row.getString("event_status"), row.getBoolean("is_rollback"),
            row.getString("repository_url"), row.getString("commit_sha"), row.getString("pull_request"),
            row.getString("pipeline_id"), row.getString("run_url"), row.getString("job_url"),
            row.getString("deployment_url"), row.getString("artifact"));

    private final JdbcTemplate jdbc;

    /** A successful retry never replaces previously recorded evidence. */
    public record Receipt(String eventId, boolean duplicate) {
    }

    public Receipt record(DeploymentEvent event) {
        String workspace = authenticatedWorkspace();
        // A single auto-committed insert arbitrates concurrent retries. A failed insert must not
        // put the replay lookup in an aborted PostgreSQL transaction.
        try {
            jdbc.update("INSERT INTO hzb_deployment_event (workspace_id, " + FIELDS + ") "
                            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    workspace, event.eventId(), event.source(), event.time(), event.serviceName(),
                    event.serviceNamespace(), event.environment(), event.version(), event.status(), event.rollback(),
                    event.repositoryUrl(), event.commitSha(), event.pullRequest(), event.pipelineId(),
                    event.runUrl(), event.jobUrl(), event.deploymentUrl(), event.artifact());
            return new Receipt(event.eventId(), false);
        } catch (DuplicateKeyException duplicate) {
            var original = jdbc.queryForObject(SELECT + "WHERE workspace_id = ? AND event_source = ? AND event_id = ?",
                    EVENT, workspace, event.source(), event.eventId());
            if (!event.equals(original)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Deployment event identity already used");
            }
            return new Receipt(event.eventId(), true);
        }
    }

    /** Inclusive window, with one extra row to signal truncation. */
    public List<DeploymentEvent> between(String workspace, String serviceName, String serviceNamespace,
                                         String environment, long start, long end) {
        return scoped(workspace, serviceName, serviceNamespace, environment,
                " AND event_time BETWEEN ? AND ?" + ORDER + " LIMIT 101", start, end);
    }

    public Optional<DeploymentEvent> preceding(String workspace, String serviceName, String serviceNamespace,
                                                String environment, long start) {
        var events = scoped(workspace, serviceName, serviceNamespace, environment,
                " AND event_status = 'SUCCESS' AND event_time < ?" + ORDER + " LIMIT 2", start);
        // Source and event identifiers order the list, but cannot break a tie for the preceding deployment.
        if (events.size() == 2 && events.getFirst().time() == events.getLast().time()) {
            return Optional.empty();
        }
        return events.stream().findFirst();
    }

    /** Both releases must refer to the same operator-configured repository as the original log. */
    public record SuccessfulPair(DeploymentEvent current, DeploymentEvent baseline) {
        public String confirmedRepository(String configured, String reported) {
            if (configured == null || reported == null || current.repositoryUrl() == null || baseline.repositoryUrl() == null) {
                return null;
            }
            try {
                String repository = CodeLocationLinks.repository(configured, null);
                return repository.equals(CodeLocationLinks.repository(reported, null))
                        && repository.equals(CodeLocationLinks.repository(current.repositoryUrl(), null))
                        && repository.equals(CodeLocationLinks.repository(baseline.repositoryUrl(), null)) ? repository : null;
            } catch (IllegalArgumentException invalid) {
                return null;
            }
        }
    }

    /** Read adjacent successes in one snapshot. Filtering on version or repository here could skip a rollout. */
    public Optional<SuccessfulPair> successfulPair(String workspace, String serviceName, String serviceNamespace,
                                                    String environment, long at) {
        var events = scoped(workspace, serviceName, serviceNamespace, environment,
                " AND event_status = 'SUCCESS' AND event_time <= ?" + ORDER + " LIMIT 3", at);
        if (events.size() < 2 || events.getFirst().time() == events.get(1).time()
                || events.size() == 3 && events.get(1).time() == events.get(2).time()) {
            return Optional.empty();
        }
        return Optional.of(new SuccessfulPair(events.getFirst(), events.get(1)));
    }

    private List<DeploymentEvent> scoped(String workspace, String name, String namespace, String environment,
                                          String window, Long... bounds) {
        requireWorkspace(workspace);
        var args = new ArrayList<Object>(List.of(workspace, name));
        String scope = "WHERE workspace_id = ? AND service_name = ?"
                + (namespace == null ? " AND service_namespace IS NULL" : " AND service_namespace = ?")
                + (environment == null ? " AND environment IS NULL" : " AND environment = ?");
        if (namespace != null) {
            args.add(namespace);
        }
        if (environment != null) {
            args.add(environment);
        }
        args.addAll(List.of(bounds));
        return jdbc.query(SELECT + scope + window, EVENT, args.toArray());
    }

    /** Limit after ranking, so a busy service in one environment cannot hide a competing identity. */
    public List<DeploymentEvent> candidates(String workspace, String serviceName, long end) {
        requireWorkspace(workspace);
        return jdbc.query("""
                SELECT e.* FROM hzb_deployment_event e
                JOIN (
                    SELECT workspace_id, event_source, event_id, ROW_NUMBER() OVER (
                        PARTITION BY service_namespace, environment
                        ORDER BY event_time DESC, event_source, event_id
                    ) AS position_in_scope
                    FROM hzb_deployment_event WHERE workspace_id = ? AND service_name = ? AND event_time <= ?
                ) ranked ON e.workspace_id = ranked.workspace_id AND e.event_source = ranked.event_source
                    AND e.event_id = ranked.event_id
                WHERE ranked.position_in_scope = 1
                ORDER BY e.event_time DESC, e.event_source, e.event_id LIMIT 101
                """, EVENT, workspace, serviceName, end);
    }

    private static void requireWorkspace(String workspace) {
        if (!authenticatedWorkspace().equals(workspace)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Workspace access denied");
        }
    }

    private static String authenticatedWorkspace() {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || workspace.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authenticated workspace required");
        }
        return workspace;
    }
}
