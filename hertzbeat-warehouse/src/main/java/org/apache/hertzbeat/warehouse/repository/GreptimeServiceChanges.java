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

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.LOG_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.attribute;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;
import static org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.FAILED;
import static org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.SERVER;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext.Deployment;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Bucket;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeLogs;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Bounded release evidence for an exact deployment, with separate discovery for incomplete identities. */
@Repository
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
@RequiredArgsConstructor
public class GreptimeServiceChanges {
    private static final String METRICS = "greptime_physical_table";
    private static final Set<String> METRIC_BUILD_COLUMNS =
            Set.of("service_version", "service_name", "hertzbeat_workspace_id", "greptime_timestamp");
    private static final String VERSION = "json_get_string(s.resource_attributes, '$[\"service.version\"]')";
    private static final String RESOURCE_BUILD = "SELECT s.timestamp AS observed_at, " + VERSION + " AS version, "
            + attribute("s.resource_attributes", "vcs.repository.url.full") + " AS repository_url, "
            + attribute("s.resource_attributes", "vcs.ref.head.revision") + " AS revision, "
            + attribute("s.resource_attributes", "git.commit.sha") + " AS git_sha";
    private static final String BUILD_ORDER = "last_seen DESC, version NULLS LAST, repository_url NULLS FIRST, commit_sha NULLS FIRST";
    private static final Pattern TRACE_ID = Pattern.compile("[0-9a-f]{32}");
    private static final Pattern SPAN_ID = Pattern.compile("[0-9a-f]{16}");
    private static final String RESOURCE_DIMENSIONS = "NULLIF(json_get_string(resource_attributes, "
            + "'$[\"service.namespace\"]'), '') AS ns, NULLIF(json_get_string(resource_attributes, "
            + "'$[\"deployment.environment.name\"]'), '') AS env";
    private final GreptimeSqlQueryExecutor executor;
    private final GreptimeServiceObservationRepository observations;

    /** Distinct dimensions observed for the requested name. Missing attributes remain null. */
    public record Candidate(String serviceNamespace, String environment) {
    }

    /** Observed together on one resource or metric sample. Times are epoch milliseconds. */
    public record Build(String version, String repositoryUrl, String commitSha, long firstSeen, long lastSeen) {
    }

    /** Preserve nanoseconds until equivalent repositories and revisions have been merged. */
    public record Failure(String traceId, String spanId, long timeNanos) {
    }

    /** All span kinds contribute build sightings. Only server spans contribute requests and failures. */
    public record TraceBuild(Build build, long requests, long errors, Failure sample) {
    }

    private Map<String, Set<String>> columns(String... tables) {
        var columns = new HashMap<String, Set<String>>();
        for (var row : executor.executeStrict("SELECT table_name, column_name FROM information_schema.columns"
                + " WHERE table_catalog = 'greptime' AND table_schema = current_schema() AND table_name IN ("
                + Arrays.stream(tables).map(GreptimePeerCalls::literal).collect(Collectors.joining(",")) + ")")) {
            columns.computeIfAbsent((String) row.get("table_name"), ignored -> new HashSet<>())
                    .add((String) row.get("column_name"));
        }
        return columns;
    }

    /** Apply the name and any known dimensions before limiting the distinct identities across signals. */
    public List<Candidate> candidates(Scope scope, boolean anyNamespace) {
        var columns = columns(METRICS, LOG_TABLE_NAME, TRACE_TABLE_NAME);
        var sources = new ArrayList<String>();
        String name = " AND service_name = " + literal(scope.exactName());
        if (columns.getOrDefault(TRACE_TABLE_NAME, Set.of()).contains("resource_attributes")) {
            sources.add("SELECT ns, env FROM "
                    + GreptimeServiceSpans.observations(scope.workspace(), scope.start(), scope.end())
                    + " spans WHERE workspace = " + literal(scope.workspace()) + name);
        }
        if (columns.getOrDefault(LOG_TABLE_NAME, Set.of()).contains("resource_attributes")) {
            sources.add("SELECT " + RESOURCE_DIMENSIONS + " FROM " + LOG_TABLE_NAME + " WHERE "
                    + GreptimeNativeLogs.WORKSPACE + " = " + literal(scope.workspace()) + name
                    + " AND " + GreptimeServiceSpans.inWindow("timestamp", scope.start(), scope.end()));
        }
        var labels = columns.getOrDefault(METRICS, Set.of());
        if (labels.contains("service_name") && labels.contains("hertzbeat_workspace_id")) {
            sources.add("SELECT " + label(labels, "service_namespace") + " AS ns, "
                    + label(labels, "deployment_environment_name") + " AS env FROM " + METRICS
                    + " WHERE hertzbeat_workspace_id = " + literal(scope.workspace()) + name
                    + " AND " + GreptimeServiceSpans.inWindow("greptime_timestamp", scope.start(), scope.end()));
        }
        if (sources.isEmpty()) {
            return List.of();
        }
        String filters = "";
        if (!anyNamespace || scope.exactNamespace() != null) {
            String namespace = scope.exactNamespace() == null ? "" : scope.exactNamespace();
            filters = " AND COALESCE(ns, '') = " + literal(namespace);
        }
        if (scope.environment() != null) {
            filters += " AND env = " + literal(scope.environment());
        }
        return executor.executeStrict("SELECT DISTINCT ns, env FROM (" + String.join(" UNION ALL ", sources)
                + ") candidates WHERE true" + filters + " ORDER BY ns NULLS FIRST, env NULLS FIRST LIMIT 101").stream()
                .map(row -> new Candidate((String) row.get("ns"), (String) row.get("env"))).toList();
    }

    private static String label(Set<String> labels, String column) {
        return labels.contains(column) ? "NULLIF(" + column + ", '')" : "CAST(NULL AS STRING)";
    }

    public List<TraceBuild> traceBuilds(Scope scope) {
        String spans = RESOURCE_BUILD + ", trace_id, span_id, CASE WHEN " + SERVER + " THEN 1 ELSE 0 END AS is_server,"
                + " CASE WHEN " + SERVER + " AND " + FAILED + " THEN 1 ELSE 0 END AS failed FROM "
                + GreptimeServiceSpans.observations(scope.workspace(), scope.start(), scope.end()) + " s WHERE " + identity(scope);
        // Bound discovery-only builds, versioned traffic and unversioned traffic independently.
        // In particular a stream of client-only builds must not displace an unknown server request.
        String sql = """
                WITH samples AS (
                    SELECT CASE WHEN trim(version) <> '' THEN version END AS version, repository_url,
                           CASE WHEN lower(revision) <> lower(git_sha) THEN NULL ELSE COALESCE(revision, git_sha) END AS commit_sha,
                           observed_at, is_server, failed, trace_id, span_id,
                           CASE WHEN failed = 1 AND regexp_like(trace_id, '^[0-9a-f]{32}$') AND trace_id <> '00000000000000000000000000000000'
                                AND regexp_like(span_id, '^[0-9a-f]{16}$') AND span_id <> '0000000000000000'
                                THEN CAST(observed_at AS BIGINT) END AS sample_ns
                    FROM (%1$s) resources WHERE is_server = 1 OR trim(version) <> ''
                ), builds AS (
                    SELECT version, repository_url, commit_sha,
                           CAST(MIN(observed_at) AS BIGINT) AS first_seen, CAST(MAX(observed_at) AS BIGINT) AS last_seen,
                           SUM(is_server) AS requests, SUM(failed) AS errors,
                           first_value(trace_id ORDER BY sample_ns DESC NULLS LAST, trace_id, span_id) AS trace_id,
                           first_value(span_id ORDER BY sample_ns DESC NULLS LAST, trace_id, span_id) AS span_id,
                           MAX(sample_ns) AS sample_ns
                    FROM samples GROUP BY 1, 2, 3
                ), ranked AS (
                    SELECT *, ROW_NUMBER() OVER (PARTITION BY version IS NULL, requests = 0 ORDER BY %2$s) AS build_rank
                    FROM builds
                )
                SELECT version, repository_url, commit_sha, first_seen, last_seen, requests, errors, trace_id, span_id, sample_ns
                FROM ranked WHERE build_rank <= 101 ORDER BY %2$s
                """.formatted(spans, BUILD_ORDER);
        return executor.executeStrict(sql).stream().map(row -> traceBuild(row, scope)).toList();
    }

    private static TraceBuild traceBuild(Map<String, Object> row, Scope scope) {
        long requests = ((Number) row.get("requests")).longValue();
        long errors = ((Number) row.get("errors")).longValue();
        if (requests < 0 || errors < 0 || errors > requests) {
            throw new IllegalStateException("Invalid server request counts");
        }
        Failure sample = null;
        if (errors > 0 && row.get("sample_ns") instanceof Number time
                && row.get("trace_id") instanceof String trace && TRACE_ID.matcher(trace).matches() && !trace.equals("0".repeat(32))
                && row.get("span_id") instanceof String span && SPAN_ID.matcher(span).matches() && !span.equals("0".repeat(16))
                && time.longValue() >= TimeUnit.MILLISECONDS.toNanos(scope.start())
                && time.longValue() <= TimeUnit.MILLISECONDS.toNanos(scope.end())) {
            sample = new Failure(trace, span, time.longValue());
        }
        return new TraceBuild(build(row, TimeUnit.NANOSECONDS), requests, errors, sample);
    }

    public List<Build> logBuilds(Scope scope) {
        // A deployment announcement is not a runtime sample, even for event versions we cannot decode yet.
        return builds(RESOURCE_BUILD + " FROM " + GreptimeNativeLogs.SOURCE + " s WHERE " + identity(scope)
                + " AND COALESCE(s.event_name, '') NOT LIKE 'dev.cdevents.service.deployed.%'", TimeUnit.NANOSECONDS);
    }

    public List<Build> metricBuilds(Scope scope) {
        var labels = columns(METRICS).getOrDefault(METRICS, Set.of());
        if (!labels.containsAll(METRIC_BUILD_COLUMNS)
                || (scope.exactNamespace() != null && !labels.contains("service_namespace"))
                || (scope.environment() != null && !labels.contains("deployment_environment_name"))) {
            return List.of();
        }
        return builds("SELECT greptime_timestamp AS observed_at, service_version AS version, "
                + label(labels, "vcs_repository_url_full") + " AS repository_url, "
                + label(labels, "vcs_ref_head_revision") + " AS revision, "
                + label(labels, "git_commit_sha") + " AS git_sha FROM " + METRICS
                + " WHERE hertzbeat_workspace_id = " + literal(scope.workspace()) + " AND service_name = " + literal(scope.exactName())
                + exactLabel(labels, "service_namespace", scope.exactNamespace())
                + exactLabel(labels, "deployment_environment_name", scope.environment())
                + " AND " + GreptimeServiceSpans.inWindow("greptime_timestamp", scope.start(), scope.end()), TimeUnit.MILLISECONDS);
    }

    private static String exactLabel(Set<String> labels, String column, String value) {
        if (!labels.contains(column)) {
            return "";
        }
        return value == null ? " AND NULLIF(" + column + ", '') IS NULL" : " AND " + column + " = " + literal(value);
    }

    /** Resolve aliases on each row before grouping. Conflicting revisions cannot identify a commit. */
    private List<Build> builds(String samples, TimeUnit precision) {
        String sql = """
                SELECT version, repository_url,
                       CASE WHEN revision <> git_sha THEN NULL ELSE COALESCE(revision, git_sha) END AS commit_sha,
                       CAST(MIN(observed_at) AS BIGINT) AS first_seen, CAST(MAX(observed_at) AS BIGINT) AS last_seen
                FROM (%s) samples WHERE NULLIF(trim(version), '') IS NOT NULL
                GROUP BY 1, 2, 3 ORDER BY last_seen DESC, version, repository_url NULLS FIRST, commit_sha NULLS FIRST LIMIT 101
                """.formatted(samples).strip();
        return executor.executeStrict(sql).stream().map(row -> build(row, precision)).toList();
    }

    private static Build build(Map<String, Object> row, TimeUnit precision) {
        return new Build((String) row.get("version"),
                optional(row, "repository_url"), optional(row, "commit_sha"),
                precision.toMillis(((Number) row.get("first_seen")).longValue()),
                precision.toMillis(((Number) row.get("last_seen")).longValue()));
    }

    public List<Deployment> deployments(Scope scope) {
        if (executor.discoverTables().stream().noneMatch(row -> row.containsValue(LOG_TABLE_NAME))) {
            return List.of();
        }
        String sql = "SELECT CAST(s.timestamp AS BIGINT) AS time_ns, " + VERSION + " AS version,"
                + " json_get_string(s.log_attributes, '$[\"log.record.uid\"]') AS uid FROM " + LOG_TABLE_NAME
                + " s WHERE " + identity(scope) + " AND s.event_name" + GreptimeServiceContext.DEPLOYED_EVENTS
                + " ORDER BY s.timestamp DESC, uid, version LIMIT 101";
        return executor.executeStrict(sql).stream().map(row -> new Deployment(millis(row, "time_ns"),
                optional(row, "version"), optional(row, "uid"))).toList();
    }

    public List<Bucket> trend(Scope scope) {
        return observations.trend(scope, null, null, null);
    }

    private static String identity(Scope scope) {
        return GreptimeServiceObservationRepository.identity("s", scope, scope.exactName(),
                scope.exactNamespace(), scope.environment());
    }

    private static String optional(Map<String, Object> row, String key) {
        String value = (String) row.get(key);
        return value == null || value.isBlank() ? null : value;
    }

    private static long millis(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue() / 1_000_000L;
    }
}
