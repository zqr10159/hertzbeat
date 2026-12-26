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
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Build;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Candidate;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext.Deployment;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;

class GreptimeServiceChangesTest {
    private final GreptimeSqlQueryExecutor executor = mock(GreptimeSqlQueryExecutor.class);
    private final GreptimeServiceChanges changes =
            new GreptimeServiceChanges(executor, new GreptimeServiceObservationRepository(executor));
    private final Scope scope = new Scope("store", 1_000, 61_000, null, null, "cart's", null);

    @Test
    void exactNameAndTenantAreAppliedBeforeTheCandidateLimitAcrossAllSignals() {
        var statements = new ArrayList<String>();
        when(executor.executeStrict(anyString())).thenAnswer(call -> {
            String sql = call.getArgument(0);
            if (sql.contains("information_schema.columns")) {
                return List.of(Map.of("table_name", TRACE_TABLE_NAME, "column_name", "resource_attributes"),
                        Map.of("table_name", LOG_TABLE_NAME, "column_name", "resource_attributes"),
                        Map.of("table_name", "greptime_physical_table", "column_name", "service_name"),
                        Map.of("table_name", "greptime_physical_table", "column_name", "hertzbeat_workspace_id"));
            }
            statements.add(sql);
            return List.of(Map.of("ns", "shop", "env", "prod"), Map.of("env", "stage"));
        });

        assertEquals(List.of(new Candidate("shop", "prod"), new Candidate(null, "stage")),
                changes.candidates(scope, true));
        String sql = statements.getFirst();
        assertTrue(sql.contains("greptime_physical_table"));
        assertTrue(sql.contains(TRACE_TABLE_NAME) && sql.contains(LOG_TABLE_NAME));
        assertTrue(sql.contains("service_name = 'cart''s'"));
        assertTrue(sql.contains("hertzbeat_workspace_id = 'store'"));
        assertTrue(sql.contains("hertzbeat.workspace_id"));
        assertTrue(sql.contains("to_timestamp_millis(1000)") && sql.contains("to_timestamp_millis(61000)"));
        assertTrue(sql.endsWith("LIMIT 101"));
        assertFalse(sql.contains("strpos"));
        assertFalse(sql.contains("COALESCE(ns, '') = ''"));

        changes.candidates(scope, false);
        assertTrue(statements.getLast().contains("COALESCE(ns, '') = ''"));
        changes.candidates(new Scope("store", 1_000, 61_000, null, "prod", "cart's", "shop"), false);
        assertTrue(statements.getLast().contains("COALESCE(ns, '') = 'shop' AND env = 'prod'"));
    }

    @Test
    void nativeBuildsKeepSameRowEvidenceAndExcludeDeploymentLogs() throws SQLException {
        try (var db = DriverManager.getConnection("jdbc:duckdb:"); var sql = db.createStatement()) {
            GreptimeTraceSqlTestSupport.installFunctions(db);
            sql.execute("""
                    CREATE MACRO to_timestamp_millis(t) AS CAST(t AS BIGINT) * 1000000;
                    CREATE MACRO json_get_string(v,p) AS json_extract_string(v,replace(replace(p,'$["','$."'),'"]','"'));
                    CREATE TABLE hertzbeat_otlp_logs(timestamp BIGINT, service_name VARCHAR, resource_attributes VARCHAR,
                        log_attributes VARCHAR, event_name VARCHAR);
                    INSERT INTO hertzbeat_otlp_logs SELECT ts, 'cart''s',
                        json_object('hertzbeat.workspace_id','store','service.version','v1','vcs.repository.url.full',repo,
                            'vcs.ref.head.revision',revision,'git.commit.sha',sha),
                        '{"git.commit.sha":"ignored"}', NULL FROM (VALUES
                        (1000000000,'https://git.example/cart','aaaaaaa',NULL),
                        (2000999999,'https://git.example/cart','aaaaaaa','aaaaaaa'),
                        (3000000000,NULL,NULL,NULL),
                        (4000000000,NULL,'','ccccccc'),
                        (5000000000,'https://git.example/cart','aaaaaaa','bbbbbbb'),
                        (6000000000,'https://git.example/cart',NULL,'bbbbbbb'),
                        (61000000000,'https://git.example/other',NULL,'bbbbbbb')
                    ) samples(ts,repo,revision,sha);
                    INSERT INTO hertzbeat_otlp_logs SELECT ts, name,
                        json_object('hertzbeat.workspace_id',workspace,'service.version',ver,'service.namespace',ns,
                            'deployment.environment.name',env), NULL, '' FROM (VALUES
                        (999999999,'cart''s','store','early',NULL,NULL),
                        (61000000001,'cart''s','store','late',NULL,NULL),
                        (2000000000,'other','store','foreign',NULL,NULL),
                        (2000000000,'cart''s','other','foreign',NULL,NULL),
                        (2000000000,'cart''s','store','foreign','shop',NULL),
                        (2000000000,'cart''s','store','foreign',NULL,'prod'),
                        (2000000000,'cart''s','store','   ',NULL,NULL),
                        (2000000000,'cart''s','store',NULL,NULL,NULL)
                    ) samples(ts,name,workspace,ver,ns,env);
                    CREATE TABLE hertzbeat_otlp_traces(timestamp BIGINT,timestamp_end BIGINT,duration_nano BIGINT,parent_span_id VARCHAR,
                        trace_id VARCHAR,span_id VARCHAR,span_kind VARCHAR,span_name VARCHAR,span_status_code VARCHAR,span_status_message VARCHAR,
                        trace_state VARCHAR,scope_name VARCHAR,scope_version VARCHAR,service_name VARCHAR,scope_attributes VARCHAR,
                        resource_attributes VARCHAR,span_events VARCHAR,span_links VARCHAR,span_attributes VARCHAR);
                    INSERT INTO hertzbeat_otlp_traces(timestamp,trace_id,span_id,service_name,resource_attributes,span_attributes)
                        SELECT timestamp,'trace',row_number() OVER (),service_name,resource_attributes,'{"git.commit.sha":"ignored"}'
                        FROM hertzbeat_otlp_logs;
                    INSERT INTO hertzbeat_otlp_logs SELECT 60000000000, 'cart''s',
                        '{"hertzbeat.workspace_id":"store","service.version":"released-only"}', NULL, event_name
                        FROM (VALUES ('dev.cdevents.service.deployed.0.2.0'),('dev.cdevents.service.deployed.0.3.0'),
                            ('dev.cdevents.service.deployed.0.4.0')) events(event_name)
                    """);
            var queries = captureQueries(db);
            var expected = List.of(new Build("v1", "https://git.example/other", "bbbbbbb", 61_000, 61_000),
                    new Build("v1", "https://git.example/cart", "bbbbbbb", 6_000, 6_000),
                    new Build("v1", "https://git.example/cart", null, 5_000, 5_000),
                    new Build("v1", null, "ccccccc", 4_000, 4_000),
                    new Build("v1", null, null, 3_000, 3_000),
                    new Build("v1", "https://git.example/cart", "aaaaaaa", 1_000, 2_000));
            assertEquals(expected, changes.traceBuilds(scope));
            assertEquals(expected, changes.logBuilds(scope));
            assertEquals(2, queries.size());
            assertTrue(queries.getFirst().contains(TRACE_TABLE_NAME));
            assertEquals(queries.getFirst().indexOf(TRACE_TABLE_NAME), queries.getFirst().lastIndexOf(TRACE_TABLE_NAME));
            assertFalse(queries.getLast().contains(TRACE_TABLE_NAME));
            assertTrue(queries.stream().allMatch(query -> query.endsWith("LIMIT 101")));
        }
    }

    @Test
    void metricsRetainMillisecondVersionsWithoutVcsAndFailClosedOnMissingDimensions() throws SQLException {
        try (var db = DriverManager.getConnection("jdbc:duckdb:"); var sql = db.createStatement()) {
            sql.execute("""
                    CREATE MACRO to_timestamp_millis(t) AS t;
                    CREATE TABLE greptime_physical_table(greptime_timestamp BIGINT, hertzbeat_workspace_id VARCHAR,
                        service_name VARCHAR, service_version VARCHAR);
                    INSERT INTO greptime_physical_table VALUES (1000,'store','cart''s','v1'),(61000,'store','cart''s','v1'),
                        (999,'store','cart''s','early'),(61001,'store','cart''s','late'),(2000,'other','cart''s','foreign'),
                        (2000,'store','other','foreign'),(2000,'store','cart''s',' ')
                    """);
            var queries = captureQueries(db);
            var prod = new Scope("store", 1_000, 61_000, null, "prod", "cart's", "shop");
            assertEquals(List.of(new Build("v1", null, null, 1_000, 61_000)), changes.metricBuilds(scope));
            assertEquals(List.of(), changes.metricBuilds(prod));
            assertEquals(1, queries.size(), "Missing requested dimensions rule out a match without a scan");
            sql.execute("""
                    ALTER TABLE greptime_physical_table ADD COLUMN service_namespace VARCHAR;
                    ALTER TABLE greptime_physical_table ADD COLUMN deployment_environment_name VARCHAR;
                    INSERT INTO greptime_physical_table VALUES (1234,'store','cart''s','v2','shop','prod'),
                        (1235,'store','cart''s','foreign','shop','test'),(1236,'store','cart''s','foreign','other','prod')
                    """);
            assertEquals(List.of(new Build("v2", null, null, 1_234, 1_234)), changes.metricBuilds(prod));
            assertEquals(List.of(new Build("v1", null, null, 1_000, 61_000)), changes.metricBuilds(scope));
            sql.execute("ALTER TABLE greptime_physical_table DROP COLUMN service_version");
            assertEquals(List.of(), changes.metricBuilds(scope));
            sql.execute("""
                    ALTER TABLE greptime_physical_table ADD COLUMN service_version VARCHAR;
                    ALTER TABLE greptime_physical_table DROP COLUMN hertzbeat_workspace_id
                    """);
            assertEquals(List.of(), changes.metricBuilds(scope));
            sql.execute("DROP TABLE greptime_physical_table");
            assertEquals(List.of(), changes.metricBuilds(scope));
            assertEquals(3, queries.size());
            assertTrue(queries.stream().noneMatch(query -> query.contains(TRACE_TABLE_NAME) || query.contains(LOG_TABLE_NAME)));
        }
    }

    @Test
    void metricsGroupByReportedBuildBeforeStableOverflowLimit() throws SQLException {
        try (var db = DriverManager.getConnection("jdbc:duckdb:"); var sql = db.createStatement()) {
            sql.execute("""
                    CREATE MACRO to_timestamp_millis(t) AS t;
                    CREATE TABLE greptime_physical_table AS SELECT 2500 AS greptime_timestamp, 'store' AS hertzbeat_workspace_id,
                        'cart''s' AS service_name, 'v1' AS service_version, 'https://git.example/cart' AS vcs_repository_url_full,
                        lpad(CAST(i AS VARCHAR), 7, '0') AS vcs_ref_head_revision, CAST(NULL AS VARCHAR) AS git_commit_sha
                        FROM range(103) samples(i) ORDER BY i DESC;
                    INSERT INTO greptime_physical_table VALUES (3000,'store','cart''s','v1','https://git.example/cart','aaaaaaa','bbbbbbb'),
                        (3000,'store','cart''s','v1','https://git.example/other',NULL,'ccccccc')
                    """);
            var queries = captureQueries(db);
            var builds = changes.metricBuilds(scope);
            assertEquals(101, builds.size());
            assertEquals(new Build("v1", "https://git.example/cart", null, 3_000, 3_000), builds.getFirst());
            assertEquals(new Build("v1", "https://git.example/other", "ccccccc", 3_000, 3_000), builds.get(1));
            assertEquals("0000000", builds.get(2).commitSha());
            assertEquals("0000098", builds.getLast().commitSha());
            assertEquals(1, queries.size());
        }
    }

    private List<String> captureQueries(Connection db) {
        var queries = new ArrayList<String>();
        when(executor.executeStrict(anyString())).thenAnswer(call -> {
            String query = call.getArgument(0);
            boolean discovery = query.contains("information_schema.columns");
            if (!discovery) {
                queries.add(query);
            }
            String sql = GreptimeTraceSqlTestSupport.duckDbTypes(query).replace("table_catalog = 'greptime'", "table_catalog = current_database()");
            try (var statement = db.createStatement(); var rs = statement.executeQuery(sql)) {
                var rows = new ArrayList<Map<String, Object>>();
                while (rs.next()) {
                    var row = new HashMap<String, Object>();
                    for (int i = 1; i <= rs.getMetaData().getColumnCount(); i++) {
                        row.put(rs.getMetaData().getColumnLabel(i), rs.getObject(i));
                    }
                    if (!discovery) {
                        assertEquals(Set.of("version", "repository_url", "commit_sha", "first_seen", "last_seen"), row.keySet());
                    }
                    rows.add(row);
                }
                return rows;
            }
        });
        return queries;
    }

    @Test
    void serverBucketsAndLogEventsUseOneExactWindowWithoutFillingGaps() {
        var statements = new ArrayList<String>();
        when(executor.executeStrict(anyString())).thenAnswer(call -> {
            String sql = call.getArgument(0);
            statements.add(sql);
            if (sql.contains("time_ns")) {
                return List.of(Map.of("time_ns", 4_321_000_000L, "version", "1.7.2", "uid", "log-25"));
            }
            if (sql.contains("bucket_ns")) {
                return List.of(Map.of("bucket_ns", 3_500_000_000L, "requests", 18, "errors", 2, "p95_ms", 4.5));
            }
            throw new AssertionError(sql);
        });
        when(executor.discoverTables()).thenReturn(List.of(Map.of("Tables", LOG_TABLE_NAME)));

        assertEquals(List.of(new Deployment(4_321, "1.7.2", "log-25")), changes.deployments(scope));
        var trend = changes.trend(scope);
        assertEquals(1, trend.size());
        assertEquals(3_500, trend.getFirst().start());
        assertEquals(18, trend.getFirst().requests());
        assertEquals(2, trend.getFirst().errors());
        assertEquals(4.5, trend.getFirst().latencyP95Ms());
        for (String sql : statements) {
            assertTrue(sql.contains("'store'") && sql.contains("service_name = 'cart''s'"));
            assertTrue(sql.contains("to_timestamp_millis(1000)") && sql.contains("to_timestamp_millis(61000)"));
            assertTrue(sql.contains("COALESCE(") && sql.contains(", '') = ''"));
        }
        assertTrue(statements.getFirst().contains("event_name" + GreptimeServiceContext.DEPLOYED_EVENTS));
        assertTrue(statements.getFirst().endsWith("LIMIT 101"));
        assertTrue(statements.getLast().contains("SPAN_KIND_SERVER"));
        assertTrue(statements.getLast().contains("date_bin(INTERVAL '2500 milliseconds', timestamp, "
                + "to_timestamp_millis(1000))"));
        assertTrue(statements.getLast().contains("uddsketch_calc(0.95"));
    }

    @Test
    void storageFailuresAreDistinguishableFromSuccessfulEmptyQueries() {
        assertEquals(List.of(), changes.candidates(scope, true));
        assertEquals(List.of(), changes.deployments(scope));
        when(executor.executeStrict(anyString())).thenThrow(new IllegalStateException("unavailable"));
        assertThrows(IllegalStateException.class, () -> changes.candidates(scope, true));
        assertThrows(IllegalStateException.class, () -> changes.traceBuilds(scope));
        assertThrows(IllegalStateException.class, () -> changes.logBuilds(scope));
        assertThrows(IllegalStateException.class, () -> changes.metricBuilds(scope));
        assertThrows(IllegalStateException.class, () -> changes.trend(scope));
    }
}
