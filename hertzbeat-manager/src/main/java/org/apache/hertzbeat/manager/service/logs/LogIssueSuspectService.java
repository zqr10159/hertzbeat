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

package org.apache.hertzbeat.manager.service.logs;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.io.IOException;
import java.nio.file.Files;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.dto.log.HistoricalLogRow;
import org.apache.hertzbeat.manager.service.delivery.DeploymentHistory;
import org.apache.hertzbeat.manager.service.logs.LogIssueSourceRepositories.Binding;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Attribute the first retained occurrence of a scoped issue to a line in its deployed source. */
@Service
@RequiredArgsConstructor
@EnableConfigurationProperties(LogIssueSourceRepositories.class)
public class LogIssueSuspectService {
    private final JdbcTemplate sql;
    private final LogQueryService logs;
    private final LogIssueSourceRepositories repositories;
    private final ObjectProvider<InvestigationQueryRepository> investigations;
    private final DeploymentHistory deployments;

    /** Non-merge commits introduced since the baseline, in Git topological order. */
    public record CommitRange(List<String> commits, boolean truncated) { }

    /** Event sources identify deployment producers, independently of the telemetry source. */
    public record Comparison(String repositoryUrl, String source, String eventId, String baselineVersion,
                             String baselineRevision, String baselineSource, String baselineEventId, String state,
                             @JsonInclude(JsonInclude.Include.NON_NULL) CommitRange range) { }

    /** Source evidence for an operator. Repository paths on the server are private. */
    public record Evidence(String state, String uid, String firstNs, String release, String revision, String commit,
                           Instant authored, String path, Integer line, List<String> nearby,
                           @JsonInclude(JsonInclude.Include.NON_NULL) Comparison comparison) {
        static Evidence state(String state) { return new Evidence(state, null, null, null, null, null, null, null, null, List.of(), null); }
    }

    private record Origin(String key, Long first) { }

    public Evidence inspect(String workspace, String source, UUID id) {
        var origins = sql.query("SELECT fingerprint,first_seen_ns FROM hzb_log_error_issue WHERE workspace_id=? AND source_kind=? AND issue_id=?",
                (r, n) -> new Origin(r.getString(1), r.getObject(2, Long.class)), workspace, source, id.toString());
        if (origins.isEmpty()) return Evidence.state("missing");
        var scoped = repositories.repositories().stream().filter(b -> b.inScope(workspace, source)).toList();
        if (scoped.isEmpty()) return Evidence.state("unconfigured");
        var origin = origins.getFirst();
        if (origin.first() == null || origin.first() <= 0) return Evidence.state("insufficient");
        long ms = origin.first() / 1_000_000L;
        var q = new LogQueryService.FacetQuery(workspace, null, ms, ms + 1, null, null, null, null, null, null, null, null,
                null, null, null, false, false);
        var population = logs.errorIssueRecords(q, null);
        if (population.overBudget()) return Evidence.state("over_budget");
        var rows = population.records().stream().filter(r -> origin.first().equals(r.getTimeUnixNano()))
                .filter(r -> {
                    var fingerprint = LogIssueFingerprint.identify(r);
                    return fingerprint != null && fingerprint.key().equals(origin.key());
                }).toList();
        if (rows.isEmpty()) return Evidence.state("insufficient");
        if (rows.size() > 1) return Evidence.state("ambiguous");
        return selectRepository(scoped, rows.getFirst());
    }

    private Evidence selectRepository(List<Binding> scoped, LogEntry row) {
        var resource = row.getResource();
        String service = LogIssueFingerprint.text(resource, "service.name", "service_name");
        String namespace = LogIssueFingerprint.text(resource, "service.namespace", "service_namespace");
        String environment = LogIssueFingerprint.text(resource, "deployment.environment.name", "deployment_environment_name", "environment");
        if (!agrees(resource, service, "service.name", "service_name")
                || !agrees(resource, namespace, "service.namespace", "service_namespace")
                || !matchesEnvironment(resource, environment)) return Evidence.state("insufficient");
        var bindings = scoped.stream().filter(b -> b.matchesService(namespace, service))
                .filter(b -> b.environment() == null || b.environment().equals(environment)).toList();
        if (bindings.isEmpty()) return Evidence.state("unconfigured");
        // A single legacy mapping can identify a local checkout without repository telemetry.
        if (bindings.size() == 1 && bindings.getFirst().repositoryUrl() == null) return attribute(bindings.getFirst(), row);
        String reported = LogIssueFingerprint.text(resource, "vcs.repository.url.full");
        if (reported == null || !agrees(resource, reported, "vcs.repository.url.full")) {
            return Evidence.state(bindings.size() == 1 ? "insufficient" : "ambiguous");
        }
        var matches = bindings.stream().filter(b -> b.matchesRepository(reported)).limit(2).toList();
        if (matches.isEmpty()) return Evidence.state("unconfigured");
        if (matches.size() > 1) return Evidence.state("ambiguous");
        return attribute(matches.getFirst(), row);
    }

    private Evidence attribute(Binding binding, LogEntry row) {
        String uid = HistoricalLogRow.recordUid(row);
        String release = LogIssueFingerprint.text(row.getResource(), "service.version");
        String revision = deploymentRevision(row.getResource());
        String stack = LogIssueFingerprint.text(row.getAttributes(), "exception.stacktrace", "error.stack", "error.stack_trace");
        if (stack == null && row.getBody() instanceof Map<?, ?> body) {
            stack = LogIssueFingerprint.text(body, "exception.stacktrace", "error.stack", "error.stack_trace");
        }
        if (uid == null || release == null || revision == null
                || !agrees(row.getResource(), release, "service.version", "service_version")) {
            return Evidence.state("insufficient");
        }
        var root = binding.path();
        if (root == null || !root.isAbsolute() || !(Files.exists(root.resolve(".git")) || Files.isDirectory(root.resolve("objects"))
                && Files.isRegularFile(root.resolve("HEAD")))) return Evidence.state("unavailable");
        long ns = Objects.requireNonNull(row.getTimeUnixNano());
        String destination = occurrenceState(binding.workspace(), uid, ns);
        if (!"ready".equals(destination)) return Evidence.state(destination);
        var instant = Instant.ofEpochSecond(0, ns);
        try {
            var git = new LogIssueGitHistory(root);
            var result = git.inspect(revision, LogIssueSourceFrame.read(stack, binding), instant);
            var match = result.match();
            if (match == null) return Evidence.state(result.state());
            return new Evidence(result.state(), uid, Long.toString(ns), release, revision, match.sha(),
                    match.authored(), match.frame().path(), match.frame().line(), result.nearby(),
                    compare(binding, row, release, revision, git, match));
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return Evidence.state("unavailable");
        } catch (IOException | java.time.DateTimeException | NumberFormatException unavailable) {
            return Evidence.state("unavailable");
        }
    }

    private Comparison compare(Binding binding, LogEntry row, String release,
                               String revision, LogIssueGitHistory git, LogIssueGitHistory.Match match) {
        if (!"external".equals(binding.source()) || binding.repositoryUrl() == null) return null;
        var resource = row.getResource();
        String reported = LogIssueFingerprint.text(resource, "vcs.repository.url.full");
        if (reported == null || !agrees(resource, reported, "vcs.repository.url.full")
                || !agrees(resource, binding.service(), "service.name", "service_name")
                || !agrees(resource, binding.namespace(), "service.namespace", "service_namespace")
                || !matchesEnvironment(resource, binding.environment())
                || !agrees(resource, release, "service.version", "service_version")) return null;
        try {
            var pair = deployments.successfulPair(binding.workspace(), binding.service(), binding.namespace(),
                    binding.environment(), row.getTimeUnixNano() / 1_000_000L).orElse(null);
            if (pair == null) return null;
            var current = pair.current();
            var baseline = pair.baseline();
            if (current.rollback() || baseline.rollback() || !release.equals(current.version())
                    || !revision.equals(current.commitSha())) return null;
            String repository = pair.confirmedRepository(binding.repositoryUrl(), reported);
            if (repository == null) return null;
            String state = git.compare(baseline.commitSha(), revision, match);
            return state == null ? null : new Comparison(repository, current.source(), current.eventId(), baseline.version(),
                    baseline.commitSha(), baseline.source(), baseline.eventId(), state, git.range(baseline.commitSha(), revision));
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return null;
        } catch (IOException | DataAccessException | NumberFormatException unavailable) {
            // An unavailable comparison must not discard the independently verified line attribution.
            return null;
        }
    }

    private String occurrenceState(String workspace, String uid, long ns) {
        var reader = investigations.getIfAvailable();
        if (reader == null) return "unavailable";
        long ms = ns / 1_000_000L;
        var selected = reader.selectedLog(new InvestigationQueryRepository.LogQuery(workspace, uid, ms, ms + 1));
        if (selected.status() == InvestigationQueryRepository.Status.STORAGE_UNAVAILABLE) return "unavailable";
        if (selected.status() != InvestigationQueryRepository.Status.AVAILABLE || selected.truncated() || selected.rows().size() != 1) {
            return "insufficient";
        }
        var original = selected.rows().getFirst();
        return uid.equals(original.logRecordUid()) && Long.toString(ns).equals(original.timeUnixNano()) ? "ready" : "insufficient";
    }

    static String deploymentRevision(Map<?, ?> resource) {
        String revision = LogIssueFingerprint.text(resource, "vcs.ref.head.revision", "git.commit.sha");
        return revision != null && LogIssueGitHistory.SHA.matcher(revision).matches()
                && agrees(resource, revision, "vcs.ref.head.revision", "git.commit.sha") ? revision : null;
    }

    private static boolean matchesEnvironment(Map<?, ?> resource, String environment) {
        return agrees(resource, environment, "deployment.environment.name", "deployment_environment_name", "environment");
    }

    private static boolean agrees(Map<?, ?> resource, String expected, String... keys) {
        boolean found = false;
        for (String key : keys) {
            // Check presence separately so an explicit null cannot hide a conflicting alias.
            if (resource.containsKey(key)) {
                if (!Objects.equals(expected, resource.get(key))) return false;
                found = true;
            }
            int dot = key.lastIndexOf('.');
            if (dot < 0) continue;
            Object parent = resource;
            for (String part : key.substring(0, dot).split("\\.")) {
                parent = parent instanceof Map<?, ?> map ? map.get(part) : null;
            }
            String leaf = key.substring(dot + 1);
            if (parent instanceof Map<?, ?> map && map.containsKey(leaf)) {
                if (!Objects.equals(expected, map.get(leaf))) return false;
                found = true;
            }
        }
        return expected == null || found && !expected.isBlank();
    }
}
