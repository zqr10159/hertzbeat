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

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;

/** Exercise the manager queries against the versioned DDL, including competing webhook retries. */
class DeploymentHistoryTest {
    private JdbcTemplate jdbc;
    private DeploymentHistory history;

    @BeforeEach
    void setup() throws IOException {
        var root = Path.of("").toAbsolutePath();
        while (root != null && !Files.exists(root.resolve("hertzbeat-startup/pom.xml"))) {
            root = root.getParent();
        }
        assertThat(root).as("repository root").isNotNull();
        String sql = Files.readString(root.resolve("hertzbeat-startup/src/main/resources/db/migration/"
                + "h2/V200__create_entity_foundation.sql"));
        var url = "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1";
        jdbc = new JdbcTemplate(new DriverManagerDataSource(url));
        int start = sql.indexOf("CREATE TABLE hzb_deployment_event (");
        assertThat(start).isNotNegative();
        jdbc.execute(sql.substring(start, sql.indexOf(';', start)));
        history = new DeploymentHistory(jdbc);
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team");
    }

    @AfterEach
    void close() {
        AuthTokenRequestContext.clear();
        jdbc.execute("SHUTDOWN");
    }

    @Test
    void bindsOnlyAuthenticatedWorkspaceAndDoesNotMutateReplayedEvents() {
        var event = event("1", "CI", 5, null, null, "SUCCESS");
        AuthTokenRequestContext.bindWorkspaceId("other");
        assertThat(history.record(event)).isEqualTo(new DeploymentHistory.Receipt("1", false));
        assertThat(history.record(event).duplicate()).isTrue();
        var conflict = assertThrows(ResponseStatusException.class,
                () -> history.record(event("1", "CI", 5, null, null, "FAILED")));
        assertThat(conflict.getStatusCode().value()).isEqualTo(409);
        assertThat(history.between("team", "Cart", null, null, 1, 6)).containsExactly(event);
        assertThat(history.record(event("1", "ci", 5, null, null, "FAILED")).duplicate()).isFalse();
        assertThrows(ResponseStatusException.class, () -> history.candidates("other", "Cart", 5));
        assertThrows(ResponseStatusException.class, () -> history.between("other", "Cart", null, null, 1, 6));
        assertThrows(ResponseStatusException.class, () -> history.preceding("other", "Cart", null, null, 6));
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("Team");
        assertThat(history.candidates("Team", "Cart", 5)).isEmpty();
        assertThat(history.record(event).duplicate()).isFalse();
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId(null);
        assertThrows(ResponseStatusException.class, () -> history.record(event));
    }

    @Test
    void separatesAbsentDimensionsAndBoundsPreviousSuccessStrictlyBeforeStart() {
        var prior = event("a", "ci", 1, null, "prod", "SUCCESS");
        var failure = event("b", "ci", 2, null, "prod", "FAILED");
        var atStart = event("c", "ci", 3, null, "prod", "SUCCESS");
        var atEnd = event("d", "ci", 4, null, "prod", "CANCELLED");
        var sibling = event("e", "ci", 5, "web", "prod", "SUCCESS");
        var unscoped = event("f", "ci", 3, null, null, "STARTED");
        var otherCase = event("g", "ci", 2, null, "Prod", "SUCCESS");
        for (var event : List.of(prior, failure, atStart, atEnd, sibling, unscoped, otherCase)) {
            history.record(event);
        }
        assertThat(history.between("team", "Cart", null, "prod", 3, 4)).containsExactly(atEnd, atStart);
        assertThat(history.between("team", "Cart", null, null, 1, 6)).containsExactly(unscoped);
        assertThat(history.between("team", "cart", null, "prod", 1, 6)).isEmpty();
        assertThat(history.preceding("team", "Cart", null, "prod", 3)).contains(prior);
        assertThat(history.preceding("team", "Cart", null, "prod", 1)).isEmpty();
        assertThat(history.preceding("team", "Cart", null, null, 6)).isEmpty();
        assertThat(history.candidates("team", "Cart", 4)).containsExactly(atEnd, unscoped, otherCase);
        assertThat(history.candidates("team", "Cart", 5)).containsExactly(sibling, atEnd, unscoped, otherCase);
    }

    @Test
    void avoidsClaimingOnePrecedingReleaseWhenTwoSuccessesShareTheLatestTimestamp() {
        var first = event("a", "ci", 8, null, "prod", "SUCCESS");
        var second = event("b", "gitops", 8, null, "prod", "SUCCESS");
        var latest = event("c", "ci", 10, null, "prod", "SUCCESS");
        for (var row : List.of(first, second, latest)) {
            history.record(row);
        }
        assertThat(history.preceding("team", "Cart", null, "prod", 9)).isEmpty();
        assertThat(history.between("team", "Cart", null, "prod", 8, 9)).containsExactly(first, second);
        assertThat(history.preceding("team", "Cart", null, "prod", 11)).contains(latest);
    }

    @Test
    void pairsOnlyAdjacentSuccessesInScopeWhenNeitherTimestampIsTied() {
        var baseline = event("a", "ci", 5, "shop", "prod", "SUCCESS");
        var current = event("b", "gitops", 8, "shop", "prod", "SUCCESS");
        for (var row : List.of(baseline, current,
                event("c", "ci", 6, "shop", "prod", "FAILED"),
                event("d", "ci", 7, null, "prod", "SUCCESS"),
                event("e", "ci", 7, "shop", "stage", "SUCCESS"),
                event("f", "ci", 9, "shop", "prod", "SUCCESS"))) {
            history.record(row);
        }
        assertThrows(ResponseStatusException.class, () -> history.successfulPair("other", "Cart", "shop", "prod", 8));
        assertThat(history.successfulPair("team", "Cart", "shop", "prod", 7)).isEmpty();
        assertThat(history.successfulPair("team", "Cart", "shop", "prod", 8))
                .contains(new DeploymentHistory.SuccessfulPair(current, baseline));
        history.record(event("g", "other", 5, "shop", "prod", "SUCCESS"));
        assertThat(history.successfulPair("team", "Cart", "shop", "prod", 8)).isEmpty();
        history.record(event("h", "other", 8, "shop", "prod", "SUCCESS"));
        assertThat(history.successfulPair("team", "Cart", "shop", "prod", 8)).isEmpty();
    }

    @Test
    void selectsOneLatestEventPerIdentityBeforeApplyingTheOverflowLimit() {
        for (int i = 1; i <= 104; i++) {
            history.record(event("prod-" + i, "ci", i + 200, null, "prod", "SUCCESS"));
            history.record(event("tenant-" + i, "ci", i, "tenant-" + i, null, "STARTED"));
        }
        var events = history.between("team", "Cart", null, "prod", 0, 400);
        assertThat(events).hasSize(101);
        assertThat(events.getLast().time()).isEqualTo(204);
        var candidates = history.candidates("team", "Cart", 400);
        assertThat(candidates).hasSize(101);
        assertThat(candidates.getFirst().time()).isEqualTo(304);
        assertThat(candidates.getLast().time()).isEqualTo(5);
    }

    @Test
    void parallelIdenticalRequestsCommitExactlyOnce() throws Exception {
        var event = event("1", "ci", 5, null, null, "SUCCESS");
        var start = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(4)) {
            var requests = IntStream.range(0, 4).mapToObj(i -> pool.submit(() -> {
                AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team");
                try {
                    start.await();
                    return history.record(event).duplicate();
                } finally {
                    AuthTokenRequestContext.clear();
                }
            })).toList();
            start.countDown();
            int inserts = 0;
            for (var request : requests) {
                if (!request.get()) {
                    inserts++;
                }
            }
            assertThat(inserts).isOne();
        }
        assertThat(history.between("team", "Cart", null, null, 1, 5)).containsExactly(event);
    }

    private static DeploymentEvent event(String id, String source, long time, String ns, String env, String status) {
        return new DeploymentEvent(id, source, time, "Cart", ns, env, "v2", status, true,
                "https://git.example/org/cart", "abcdef1", "12", "main", "https://ci.example/run/7",
                "https://ci.example/job/8", "https://ci.example/deploy/9", "pkg:oci/cart@v2");
    }
}
