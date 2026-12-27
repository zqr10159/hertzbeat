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

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.zip.DeflaterOutputStream;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.dto.investigation.InvestigationLogRecord;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.controller.LogIssueSuspectController;
import org.apache.hertzbeat.manager.service.delivery.DeploymentEvent;
import org.apache.hertzbeat.manager.service.delivery.DeploymentHistory;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository;
import org.apache.hertzbeat.warehouse.store.history.tsdb.LogIssuePopulation;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class LogIssueGitHistoryTest {
    private static final Instant FIRST = Instant.ofEpochSecond(1_800_000_000);
    private static final String FILE = "job.py";
    private static final String ORIGINAL = "first\noriginal\nlast\n";
    private static final String REPOSITORY = "https://git.example/team/worker";
    @TempDir
    Path repository;
    private String baseline;

    @BeforeEach
    void setup() throws Exception {
        var check = new ProcessBuilder("git", "--no-lazy-fetch", "--version").redirectErrorStream(true).start();
        assertTrue(check.waitFor(5, TimeUnit.SECONDS));
        assumeTrue(check.exitValue() == 0, "Attribution requires Git with --no-lazy-fetch");
        Files.createDirectory(repository.resolve("refs"));
        baseline = revision(null, FILE, ORIGINAL);
    }

    @Nested
    class SuspectEndpoint {
        private final long ms = FIRST.toEpochMilli();
        private final UUID id = UUID.randomUUID();
        private final UUID selfId = UUID.randomUUID();
        private final String path = "/api/logs/error-issues/" + id + "/suspect-commit";
        private final SingleConnectionDataSource db = new SingleConnectionDataSource("jdbc:h2:mem:" + id + ";MODE=MySQL", true);
        private String candidate;
        private String deployed;
        private Map<String, Object> resource;
        private LogEntry row;
        private JdbcTemplate jdbc;
        private DeploymentHistory history;
        private LogIssueSuspectService service;
        private LogIssueSuspectService multiple;
        private MockMvc mvc;

        @BeforeEach
        void prepareIncident() throws IOException {
            candidate = revision(baseline, FILE, "first\nbrokenCall()\nlast\n");
            deployed = revision(candidate, FILE, "first\nbrokenCall()\nfooter\n");
            long ns = ms * 1_000_000 + 77;
            resource = new HashMap<String, Object>(Map.of("service.name", "worker", "deployment.environment.name", "prod",
                    "service.version", "v2", "vcs.repository.url.full", REPOSITORY + ".git", "git.commit.sha", deployed));
            row = LogEntry.builder().timeUnixNano(ns).severityNumber(17).resource(resource)
                    .attributes(Map.of("log.record.uid", "log1", "error.fingerprint", "failure",
                            "exception.stacktrace", "  File \"job.py\", line 2, in run")).build();
            AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team");
            AuthTokenRequestContext.bindWorkspaceId("team");
            var root = Path.of("").toAbsolutePath();
            while (root != null && !Files.isDirectory(root.resolve("hertzbeat-startup"))) root = root.getParent();
            var schema = root.resolve("hertzbeat-startup/src/main/resources/db/migration/mysql/B200__current_schema.sql");
            new ResourceDatabasePopulator(new FileSystemResource(schema)).execute(db);
            jdbc = new JdbcTemplate(db);
            String insert = "INSERT INTO hzb_log_error_issue (workspace_id, source_kind, fingerprint, issue_id, first_seen_ns) "
                    + "VALUES ('team', ?, ?, ?, ?)";
            String key = LogIssueFingerprint.identify(row).key();
            jdbc.update(insert, "external", key, id.toString(), ns);
            jdbc.update(insert, "self", key, selfId.toString(), ns);
            history = new DeploymentHistory(jdbc);
            history.record(event("base", "ci", ms - 2, "v1", baseline, false));
            history.record(event("release", "gitops", ms - 1, "v2", deployed, false));
            history.record(event("later", "ci", ms + 1, "v3", baseline, true));
            service = suspects(jdbc, history, row, REPOSITORY, "prod");
            var other = alternative(REPOSITORY + "-fork");
            multiple = suspects(jdbc, history, row, REPOSITORY, "prod", other);
            var admission = new ObservabilityQueryAdmissionService(1, 1, 1, 1, 0, Duration.ofMillis(100));
            mvc = MockMvcBuilders.standaloneSetup(new LogIssueSuspectController(multiple, admission)).build();
        }

        @AfterEach
        void close() {
            AuthTokenRequestContext.clear();
            db.close();
        }

        @Test
        void returnsOnlyConfirmedDeploymentEvidenceAndPreservesTheMatchOnRollback() throws Exception {
            String laterHead = revision(deployed, FILE, "first\nfixed()\nfooter\n");
            var json = mvc.perform(get(path)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.state").value("matched"))
                    .andExpect(jsonPath("$.data.commit").value(candidate))
                    .andExpect(jsonPath("$.data.revision").value(deployed))
                    .andExpect(jsonPath("$.data.comparison.state").value("changed"))
                    .andExpect(jsonPath("$.data.comparison.repositoryUrl").value(REPOSITORY))
                    .andExpect(jsonPath("$.data.comparison.source").value("gitops"))
                    .andExpect(jsonPath("$.data.comparison.eventId").value("release"))
                    .andExpect(jsonPath("$.data.comparison.baselineVersion").value("v1"))
                    .andExpect(jsonPath("$.data.comparison.baselineRevision").value(baseline))
                    .andExpect(jsonPath("$.data.comparison.baselineSource").value("ci"))
                    .andExpect(jsonPath("$.data.comparison.baselineEventId").value("base"))
                    .andExpect(jsonPath("$.data.comparison.range.commits.length()").value(2))
                    .andExpect(jsonPath("$.data.comparison.range.commits[0]").value(deployed))
                    .andExpect(jsonPath("$.data.comparison.range.commits[1]").value(candidate))
                    .andExpect(jsonPath("$.data.comparison.range.truncated").value(false))
                    .andReturn().getResponse().getContentAsString();
            assertFalse(json.contains("brokenCall"));
            assertFalse(json.contains(repository.toString()));
            assertFalse(json.contains(laterHead));
            assertFalse(json.contains("fixture"));
            var self = service.inspect("team", "self", selfId);
            assertEquals("matched", self.state());
            assertNull(self.comparison());
            resource.put("service.version", "v1");
            assertNull(service.inspect("team", "external", id).comparison());
            resource.put("service.version", "v2");
            resource.put("git.commit.sha", candidate);
            assertNull(service.inspect("team", "external", id).comparison());
            resource.put("git.commit.sha", deployed);
            assertEquals("changed", service.inspect("team", "external", id).comparison().state());
            // A revert may itself be a forward commit. Its explicit rollback marker must still win.
            String revert = revision(deployed, FILE, ORIGINAL);
            resource.put("git.commit.sha", revert);
            history.record(event("rollback", "ci", ms, "v2", revert, true));
            mvc.perform(get(path)).andExpect(status().isOk()).andExpect(jsonPath("$.data.state").value("matched"))
                    .andExpect(jsonPath("$.data.revision").value(revert))
                    .andExpect(jsonPath("$.data.comparison").doesNotHaveJsonPath());
            AuthTokenRequestContext.bindWorkspaceId("other");
            mvc.perform(get(path)).andExpect(status().isForbidden());
        }

        @Test
        void selectsOnlyOneConfiguredRepositoryFromTheOriginalResource() {
            var bare = suspects(jdbc, history, row, null, null).inspect("team", "external", id);
            assertEquals("matched", bare.state());
            assertNull(bare.comparison());
            assertNull(suspects(jdbc, history, row, REPOSITORY + "-fork", "prod").inspect("team", "external", id).commit());
            assertEquals("unconfigured", suspects(jdbc, history, row, REPOSITORY, "stage").inspect("team", "external", id).state());
            resource.put("service", Map.of("name", "other"));
            assertNull(multiple.inspect("team", "external", id).commit());
            resource.put("deployment", Map.of("environment", Map.of("name", "stage")));
            resource.remove("service");
            assertNull(multiple.inspect("team", "external", id).commit());
            resource.remove("deployment");
            resource.put("service", Map.of("version", "v1"));
            assertNull(service.inspect("team", "external", id).commit());
            resource.remove("service");
            resource.put("vcs.repository.url.full", REPOSITORY + "-fork");
            assertNull(service.inspect("team", "external", id).commit());
            assertEquals("unavailable", multiple.inspect("team", "external", id).state());
            resource.put("vcs.repository.url.full", REPOSITORY);
            resource.put("vcs", Map.of("repository", Map.of("url", Map.of("full", REPOSITORY + "-fork"))));
            assertNull(service.inspect("team", "external", id).commit());
            assertNull(multiple.inspect("team", "external", id).commit());
            resource.put("vcs", Map.of("repository", Map.of("url", Collections.singletonMap("full", null))));
            assertNull(multiple.inspect("team", "external", id).commit());
            resource.remove("vcs");
            var duplicate = suspects(jdbc, history, row, REPOSITORY, "prod", alternative("https://GIT.example:443/team/worker.git/"));
            assertEquals("ambiguous", duplicate.inspect("team", "external", id).state());
            var mixed = suspects(jdbc, history, row, REPOSITORY, "prod", alternative(null));
            assertEquals(candidate, mixed.inspect("team", "external", id).commit());
            resource.remove("vcs.repository.url.full");
            assertEquals("ambiguous", mixed.inspect("team", "external", id).state());
            assertEquals("ambiguous", multiple.inspect("team", "external", id).state());
            assertNull(service.inspect("team", "external", id).commit());
            assertEquals(candidate, suspects(jdbc, history, row, null, null).inspect("team", "external", id).commit());
            resource.put("vcs.repository.url.full", repository.toString());
            assertNull(mixed.inspect("team", "external", id).commit());
            resource.remove("vcs.repository.url.full");
            resource.put("vcs", Map.of("repository", Map.of("url", Map.of("full", REPOSITORY + ".git"))));
            assertEquals(candidate, multiple.inspect("team", "external", id).commit());
        }

        @Test
        void preservesComparisonWhenOnlyTheRangeExceedsTheSharedBudget() throws Exception {
            String parent = deployed;
            for (int i = 0; i < 20; i++) {
                parent = revision(parent, FILE, ORIGINAL + i + "\n");
            }
            // The diff fits in the remaining 32 KiB budget, but the additional 21 hashes do not.
            String next = revision(parent, FILE, "first\n" + "x".repeat(31700) + "\nlast\n");
            history.record(event("next", "ci", ms, "v3", next, false));
            resource.put("service.version", "v3");
            resource.put("git.commit.sha", next);
            mvc.perform(get(path)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.commit").value(next))
                    .andExpect(jsonPath("$.data.comparison.state").value("changed"))
                    .andExpect(jsonPath("$.data.comparison.baselineRevision").value(deployed))
                    .andExpect(jsonPath("$.data.comparison.range").doesNotHaveJsonPath());
        }
    }

    private LogIssueSourceRepositories.Binding alternative(String url) {
        return new LogIssueSourceRepositories.Binding("team", null, null, "worker",
                repository.resolve("unused"), null, null, url, "prod");
    }

    private LogIssueSuspectService suspects(JdbcTemplate jdbc, DeploymentHistory history, LogEntry row, String url, String env,
                                            LogIssueSourceRepositories.Binding... others) {
        var mappings = new ArrayList<>(List.of(others));
        mappings.addAll(List.of(
                new LogIssueSourceRepositories.Binding("team", null, null, "worker", repository, null, null, url, env),
                new LogIssueSourceRepositories.Binding("team", "self", null, "worker", repository, null, null, url, env)));
        var bindings = new LogIssueSourceRepositories(mappings);
        var logs = mock(LogQueryService.class);
        when(logs.errorIssueRecords(any(), isNull())).thenReturn(new LogIssuePopulation(false, List.of(row)));
        var reader = mock(InvestigationQueryRepository.class);
        var original = new InvestigationLogRecord("log1", row.getTimeUnixNano().toString(), null, 17,
                null, null, null, null, null, Map.of(), Map.of());
        when(reader.selectedLog(any())).thenReturn(InvestigationQueryRepository.RowsResult.available(List.of(original), false));
        var beans = new DefaultListableBeanFactory();
        beans.registerSingleton("reader", reader);
        return new LogIssueSuspectService(jdbc, logs, bindings,
                beans.getBeanProvider(InvestigationQueryRepository.class), history);
    }

    private static DeploymentEvent event(String id, String source, long ms, String version, String revision, boolean rollback) {
        return new DeploymentEvent(id, source, ms, "worker", null, "prod", version, "SUCCESS", rollback, REPOSITORY,
                revision, null, null, null, null, null, null);
    }

    @Test
    void boundsTheWholeReleaseIndependentlyOfHeadAndBlamedLine() throws Exception {
        var added = new ArrayList<String>();
        String parent = baseline;
        for (int i = 0; i < 21; i++) {
            parent = revision(parent, FILE, ORIGINAL + i + "\n");
            added.addFirst(parent);
        }
        revision(parent, FILE, "unreleased\n");
        var git = new LogIssueGitHistory(repository);
        var match = inspect(git, parent, 2);
        assertEquals(baseline, match.sha());
        assertEquals("existing", git.compare(baseline, parent, match));
        var exact = git.range(baseline, added.get(1));
        assertEquals(added.subList(1, 21), exact.commits());
        assertFalse(exact.truncated());
        var capped = git.range(baseline, parent);
        assertEquals(added.subList(0, 20), capped.commits());
        assertTrue(capped.truncated());
        assertNull(git.range(baseline.substring(0, 10), parent));
        assertNull(git.range(baseline, "HEAD"));
        assertNull(git.range(baseline, "0".repeat(40)));
    }

    @Test
    void excludesMergeCommitsButIncludesNewCommitsFromBothParents() throws Exception {
        String left = revision(baseline, FILE, "left\n");
        String right = revision(baseline, FILE, "right\n");
        String merge = revision(left, FILE, "joined\n", right);
        String deployed = revision(merge, FILE, "released\n");
        var git = new LogIssueGitHistory(repository);
        var range = git.range(baseline, deployed);
        assertFalse(range.truncated());
        assertEquals(3, range.commits().size());
        assertEquals(deployed, range.commits().getFirst());
        assertTrue(range.commits().containsAll(List.of(left, right)));
    }

    @Test
    void comparesTheBlamedLineAtTheDeployedRevisionAndRecognizesOlderHistory() throws Exception {
        String candidate = revision(baseline, FILE, "first\nchanged\nlast\n");
        String deployed = revision(candidate, FILE, "header\nfirst\nchanged\nlast\n");
        var git = new LogIssueGitHistory(repository);
        var match = inspect(git, deployed, 3);
        assertEquals(candidate, match.sha());
        assertEquals("changed", git.compare(baseline, deployed, match));
        var older = inspect(git, deployed, 2);
        assertEquals(baseline, older.sha());
        assertEquals("existing", git.compare(baseline, deployed, older));
    }

    @Test
    void recognizesRevertedLinesEvenWhenAnotherLineChanged() throws Exception {
        String middle = revision(baseline, FILE, "first\nchanged\nlast\n");
        String deployed = revision(middle, FILE, "first\noriginal\n");
        var git = new LogIssueGitHistory(repository);
        var match = inspect(git, deployed, 2);
        assertEquals(deployed, match.sha());
        assertEquals("unchanged", git.compare(baseline, deployed, match));
    }

    @Test
    void declinesMissingObjectsAbbreviationsDivergenceRedeploymentAndShallowHistory() throws Exception {
        String other = revision(baseline, FILE, "different\n");
        String deployed = revision(baseline, FILE, "changed\n");
        var git = new LogIssueGitHistory(repository);
        var match = inspect(git, deployed, 1);
        assertNull(git.compare("0".repeat(40), deployed, match));
        assertNull(git.compare(baseline.substring(0, 12), deployed, match));
        assertNull(git.compare(other, deployed, match));
        assertNull(git.compare(deployed, deployed, match));
        assertNull(git.compare(baseline, deployed, new LogIssueGitHistory.Match(other, FIRST, match.frame())));
        Files.writeString(repository.resolve("shallow"), baseline + "\n");
        assertEquals("unavailable", git.inspect(deployed, List.of(match.frame()), FIRST).state());
    }

    @Test
    void omitsComparisonWhenThereAreNoTextHunks() throws Exception {
        String deployed = revision(baseline, FILE, "binary\0data\n");
        var git = new LogIssueGitHistory(repository);
        assertNull(git.compare(baseline, deployed, inspect(git, deployed, 1)));
    }

    @Test
    void declinesRenamedPathsAndKeepsOneOutputBudgetForBlameAndDiff() throws Exception {
        String renamed = revision(null, "old.py", ORIGINAL);
        String deployed = revision(renamed, FILE, "first\nchanged\nlast\n");
        var git = new LogIssueGitHistory(repository);
        assertNull(git.compare(renamed, deployed, inspect(git, deployed, 2)));
        // The patch alone fits in 32 KiB. The preceding lookups have consumed part of that allowance.
        String large = revision(baseline, FILE, "x".repeat(32350) + "\n");
        var match = inspect(git, large, 1);
        assertThrows(IOException.class, () -> git.compare(baseline, large, match));
    }

    private static LogIssueGitHistory.Match inspect(LogIssueGitHistory git, String deployed, int line) throws Exception {
        var result = git.inspect(deployed, List.of(new LogIssueSourceFrame(FILE, line)), FIRST);
        assertEquals("matched", result.state());
        return result.match();
    }

    // Synthetic loose objects in an isolated bare repository. No checkout, user configuration or hooks.
    private String revision(String parent, String file, String content, String... additionalParents) throws IOException {
        String blob = object("blob", content.getBytes(StandardCharsets.UTF_8));
        var entry = new ByteArrayOutputStream();
        entry.write(("100644 " + file + "\0").getBytes(StandardCharsets.UTF_8));
        entry.write(HexFormat.of().parseHex(blob));
        String tree = object("tree", entry.toByteArray());
        String author = "Fixture <fixture@example.invalid> " + (FIRST.getEpochSecond() - 60) + " +0000\n";
        String data = "tree " + tree + "\n" + (parent == null ? "" : "parent " + parent + "\n")
                + (additionalParents.length == 0 ? "" : "parent " + String.join("\nparent ", additionalParents) + "\n")
                + "author " + author + "committer " + author + "\nfixture\n";
        String id = object("commit", data.getBytes(StandardCharsets.UTF_8));
        Files.writeString(repository.resolve("HEAD"), id + "\n");
        return id;
    }

    private String object(String type, byte[] data) throws IOException {
        var bytes = new ByteArrayOutputStream();
        bytes.write((type + " " + data.length + "\0").getBytes(StandardCharsets.UTF_8));
        bytes.write(data);
        String id = DigestUtils.sha1Hex(bytes.toByteArray());
        Path folder = Files.createDirectories(repository.resolve("objects").resolve(id.substring(0, 2)));
        try (var output = new DeflaterOutputStream(Files.newOutputStream(folder.resolve(id.substring(2))))) {
            bytes.writeTo(output);
        }
        return id;
    }
}
