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

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LogIssueSuspectTest {
    private final LogIssueSourceRepositories.Binding app =
            new LogIssueSourceRepositories.Binding("w", null, null, "svc", Path.of("/git"), "/deployed", null, null, null);

    @Test
    void bindsRepositoryToWorkspaceSourceNamespaceAndService() {
        assertTrue(app.inScope("w", "external"));
        assertFalse(app.inScope("other", "external"));
        assertFalse(app.inScope("w", "self"));
        assertTrue(app.matchesService(null, "svc"));
        assertFalse(app.matchesService("other", "svc"));
        assertFalse(app.matchesService(null, "other"));
    }

    @Test
    void bindsOptionalRepositoryAndEnvironmentWithoutChangingBareBindings() {
        var properties = new MapConfigurationPropertySource(Map.of(
                "app.repositories[0].service", "svc", "app.repositories[0].environment", "prod",
                "app.repositories[0].repository-url", "https://git.example/org/svc",
                "app.repositories[1].service", "svc"));
        var bindings = new Binder(properties).bind("app", LogIssueSourceRepositories.class).get().repositories();
        assertEquals("prod", bindings.getFirst().environment());
        assertEquals("https://git.example/org/svc", bindings.getFirst().repositoryUrl());
        assertNull(bindings.getLast().environment());
        assertNull(bindings.getLast().repositoryUrl());
    }

    @Test
    void matchesOnlyCanonicalConfiguredRepositoryRoots() {
        var binding = new LogIssueSourceRepositories.Binding("w", null, null, "svc", Path.of("/git"),
                null, null, "https://GIT.example:443/Org/service.git/", "prod");
        assertTrue(binding.matchesRepository("https://git.example/Org/service"));
        assertFalse(binding.matchesRepository("https://git.example/org/service"));
        assertFalse(binding.matchesRepository("https://git.example/Org/service-fork"));
        assertFalse(binding.matchesRepository("https://git.example:8443/Org/service"));
        assertFalse(binding.matchesRepository(null));
        assertFalse(app.matchesRepository("https://git.example/Org/service"));
        for (String invalid : List.of("/git", "file:///git", "http://git.example/Org/service", "https://git.example/../service",
                "https://git.example/Org/service?ref=HEAD", "https://git.example/Org/%2eservice", "https://git.example/Org/service.git.git")) {
            var unsafe = new LogIssueSourceRepositories.Binding("w", null, null, "svc", Path.of("/git"),
                    null, null, invalid, "prod");
            assertFalse(unsafe.matchesRepository(invalid));
        }
    }

    @Test
    void requiresOneFullRevisionAcrossFlatAndNestedResourceAttributes() {
        String sha = "a".repeat(40);
        var vcs = Map.of("ref", Map.of("head", Map.of("revision", sha)));
        assertEquals(sha, LogIssueSuspectService.deploymentRevision(Map.of("vcs", vcs, "git.commit.sha", sha)));
        assertNull(LogIssueSuspectService.deploymentRevision(Map.of("vcs", vcs, "git.commit.sha", "b".repeat(40))));
        assertNull(LogIssueSuspectService.deploymentRevision(Map.of("vcs", vcs, "vcs.ref.head.revision", "b".repeat(40))));
        var missing = Map.of("ref", Map.of("head", Collections.singletonMap("revision", null)));
        assertNull(LogIssueSuspectService.deploymentRevision(Map.of("vcs", missing, "git.commit.sha", sha)));
        assertNull(LogIssueSuspectService.deploymentRevision(Map.of("git.commit.sha", "main")));
        assertNull(LogIssueSuspectService.deploymentRevision(Map.of()));
    }

    @Test
    void mapsOnlyLiteralSourceCoordinatesAndRetainsPathsWithIdenticalBasenames() {
        var frames = LogIssueSourceFrame.read("""
                TypeError: bad input
                    at run (file:///deployed/src/b/job.mjs:17:4)
                    at dep (/elsewhere/src/b/job.mjs:17:4)
                    at escape (file:///deployed/../secret:17:4)
                    at unknown (node:internal/timers:10:4)
                    File "/deployed/src/a/job.py", line 3, in main
                    at com.acme.Job.run(Job.java:12)
                """, app);
        assertEquals(List.of(new LogIssueSourceFrame("src/b/job.mjs", 17), new LogIssueSourceFrame("src/a/job.py", 3),
                new LogIssueSourceFrame("com/acme/Job.java", 12)), frames);
    }

    @Test
    void admitsNinetyDaysExactlyAndRequiresStrictlyEarlierAuthorAndUniqueLatestCommit() {
        Instant first = Instant.parse("2026-12-01T12:00:00Z");
        var frame = new LogIssueSourceFrame("job.py", 3);
        var oldest = new LogIssueGitHistory.Match("a".repeat(40), first.minus(Duration.ofDays(90)), frame);
        var older = new LogIssueGitHistory.Match("b".repeat(40), oldest.authored().minusSeconds(1), frame);
        var future = new LogIssueGitHistory.Match("c".repeat(40), first, frame);
        var recent = new LogIssueGitHistory.Match("d".repeat(40), first.minusSeconds(2), frame);
        assertEquals(oldest, LogIssueGitHistory.choose(List.of(oldest, older, future), first).match());
        assertEquals(recent, LogIssueGitHistory.choose(List.of(oldest, recent, recent), first).match());
        assertEquals("ambiguous", LogIssueGitHistory.choose(List.of(recent,
                new LogIssueGitHistory.Match("e".repeat(40), recent.authored(), frame)), first).state());
        assertEquals("insufficient", LogIssueGitHistory.choose(List.of(older, future), first).state());
    }
}
