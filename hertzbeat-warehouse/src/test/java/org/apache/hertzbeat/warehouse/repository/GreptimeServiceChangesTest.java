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
import static org.junit.jupiter.api.Assertions.assertNull;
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
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Failure;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.TraceBuild;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext.Deployment;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Bucket;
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

    private static void installTraceSchema(Connection db) throws SQLException {
        GreptimeTraceSqlTestSupport.installFunctions(db);
        try (var sql = db.createStatement()) {
            sql.execute("""
                    SET threads = 2;
                    CREATE MACRO to_timestamp_millis(t) AS CAST(t AS BIGINT) * 1000000;
                    CREATE MACRO json_get_string(v,p) AS json_extract_string(v,replace(replace(p,'$["','$."'),'"]','"'));
                    CREATE TABLE hertzbeat_otlp_traces(timestamp BIGINT,timestamp_end BIGINT,duration_nano BIGINT,parent_span_id VARCHAR,
                        trace_id VARCHAR,span_id VARCHAR,span_kind VARCHAR,span_name VARCHAR,span_status_code VARCHAR,span_status_message VARCHAR,
                        trace_state VARCHAR,scope_name VARCHAR,scope_version VARCHAR,service_name VARCHAR,scope_attributes VARCHAR,
                        resource_attributes VARCHAR,span_events VARCHAR,span_links VARCHAR,span_attributes VARCHAR)
                    """);
        }
    }

    @Test
    void nativeBuildsKeepSameRowEvidenceAndExcludeDeploymentLogs() throws SQLException {
        try (var db = DriverManager.getConnection("jdbc:duckdb:"); var sql = db.createStatement()) {
            installTraceSchema(db);
            sql.execute("""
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
            assertEquals(expected.stream().map(build -> new TraceBuild(build, 0, 0, null)).toList(), changes.traceBuilds(scope));
            assertEquals(expected, changes.logBuilds(scope));
            assertEquals(2, queries.size());
            assertTrue(queries.getFirst().contains(TRACE_TABLE_NAME));
            assertEquals(queries.getFirst().indexOf(TRACE_TABLE_NAME), queries.getFirst().lastIndexOf(TRACE_TABLE_NAME));
            assertFalse(queries.getLast().contains(TRACE_TABLE_NAME));
            assertTrue(queries.getFirst().contains("build_rank <= 101"));
            assertTrue(queries.getLast().endsWith("LIMIT 101"));
        }
    }

    @Test
    void groupsDeduplicatedServersAndSelectsOneValidFailureWithinTheExactScope() throws SQLException {
        try (var db = DriverManager.getConnection("jdbc:duckdb:"); var sql = db.createStatement()) {
            installTraceSchema(db);
            // Adapt the trend's time bin and percentile functions. Only the request and error totals are compared.
            sql.execute("""
                    CREATE MACRO date_bin(width,ts,origin) AS origin + ((ts-origin) // epoch_ns(width)) * epoch_ns(width);
                    CREATE MACRO uddsketch_state(size,accuracy,duration) AS quantile_cont(duration,0.95);
                    CREATE MACRO uddsketch_calc(q,state) AS state;
                    INSERT INTO hertzbeat_otlp_traces(timestamp,timestamp_end,trace_id,span_id,span_kind,span_status_code,
                        service_name,resource_attributes,span_attributes)
                    SELECT ts,ts+1,repeat(t,32),repeat(s,16),kind,status,'cart''s',
                        json_object('hertzbeat.workspace_id','store','service.namespace','shop','deployment.environment.name','prod',
                            'service.version',ver,'vcs.repository.url.full',repo,'vcs.ref.head.revision',repeat(rev,40),'git.commit.sha',repeat(sha,40)),
                        '{"service.version":"ignored","git.commit.sha":"ignored"}' FROM (VALUES
                        (1000000000, '1','1','SERVER','OK','v1','https://git.example/shop/cart','a',NULL),
                        (2000999999, 'b','1','SPAN_KIND_SERVER','STATUS_CODE_ERROR','v1','https://git.example/shop/cart',NULL,'a'),
                        (2000999999, 'a','f','SERVER','ERROR','v1','https://git.example/shop/cart','a','A'),
                        (2000999999, 'a','f','SERVER','ERROR','v1','https://git.example/shop/cart','a','A'),
                        (3000000000, '0','d','SERVER','ERROR','v1','https://git.example/shop/cart','a','a'),
                        (4000000000, 'c','0','SERVER','ERROR','v1','https://git.example/shop/cart','a','a'),
                        (5000000000, 'd','d','CLIENT','ERROR','v1','https://git.example/shop/cart','a','a'),
                        (6000000000, 'e','e','SERVER','OK','v1','https://git.example/shop/cart','a','a'),
                        (7000000000, 'f','f','CONSUMER','ERROR','other',NULL,NULL,NULL),
                        (8000000000, 'G','e','SERVER','ERROR','v2','https://git.example/shop/cart','b','c'),
                        (9000000000, 'd','G','SERVER','ERROR','v2','https://git.example/shop/cart','b','c'),
                        (10000000000,'d','a','SERVER','ERROR',' ',NULL,NULL,NULL),
                        (61000000000,'e','a','SERVER','OK',NULL,NULL,NULL,NULL)
                    ) samples(ts,t,s,kind,status,ver,repo,rev,sha);
                    INSERT INTO hertzbeat_otlp_traces(timestamp,trace_id,span_id,span_kind,span_status_code,service_name,resource_attributes)
                    SELECT ts,repeat('9',32),repeat('9',16),'SERVER','ERROR',name,
                        json_object('hertzbeat.workspace_id',workspace,'service.namespace',ns,'deployment.environment.name',env)
                    FROM (VALUES (999999999,'cart''s','store','shop','prod'), (61000000001,'cart''s','store','shop','prod'),
                        (2000000000,'cart''s','other','shop','prod'), (2000000000,'cart''s','store','shop','stage'),
                        (2000000000,'cart''s','store','other','prod'), (2000000000,'other','store','shop','prod')
                    ) samples(ts,name,workspace,ns,env)
                    """);
            var queries = captureQueries(db);
            var prod = new Scope("store", 1_000, 61_000, null, "prod", "cart's", "shop");
            String repo = "https://git.example/shop/cart";
            var builds = changes.traceBuilds(prod);
            assertEquals(List.of(
                    new TraceBuild(new Build(null, null, null, 10_000, 61_000), 2, 1, new Failure("d".repeat(32), "a".repeat(16), 10_000_000_000L)),
                    new TraceBuild(new Build("v2", repo, null, 8_000, 9_000), 2, 2, null),
                    new TraceBuild(new Build("other", null, null, 7_000, 7_000), 0, 0, null),
                    new TraceBuild(new Build("v1", repo, "a".repeat(40), 1_000, 6_000), 6, 4,
                            new Failure("a".repeat(32), "f".repeat(16), 2_000_999_999L))), builds);
            assertEquals(1, queries.size());
            assertEquals(queries.getFirst().indexOf(TRACE_TABLE_NAME), queries.getFirst().lastIndexOf(TRACE_TABLE_NAME));
            var trend = changes.trend(prod);
            assertEquals(builds.stream().mapToLong(TraceBuild::requests).sum(), trend.stream().mapToLong(Bucket::requests).sum());
            assertEquals(builds.stream().mapToLong(TraceBuild::errors).sum(), trend.stream().mapToLong(Bucket::errors).sum());
        }
    }

    @Test
    void clientBuildOverflowCannotHideOlderVersionedOrUnversionedRequests() throws SQLException {
        try (var db = DriverManager.getConnection("jdbc:duckdb:"); var sql = db.createStatement()) {
            installTraceSchema(db);
            sql.execute("""
                    INSERT INTO hertzbeat_otlp_traces(timestamp,trace_id,span_id,span_kind,span_status_code,service_name,resource_attributes)
                    SELECT 2000000000+i,'trace',CAST(i AS VARCHAR),'CLIENT','ERROR','cart''s',
                        json_object('hertzbeat.workspace_id','store','service.version','client-' || CAST(i AS VARCHAR))
                    FROM range(103) entries(i);
                    INSERT INTO hertzbeat_otlp_traces(timestamp,trace_id,span_id,span_kind,span_status_code,service_name,resource_attributes)
                    SELECT 1000000000,'server',id,'SERVER','OK','cart''s',
                        json_object('hertzbeat.workspace_id','store','service.version',ver)
                    FROM (VALUES ('1','v1'), ('2',NULL)) entries(id,ver)
                    """);
            captureQueries(db);
            var builds = changes.traceBuilds(scope);
            assertEquals(101, builds.stream().filter(row -> row.requests() == 0).count());
            assertEquals(List.of(new TraceBuild(new Build("v1", null, null, 1_000, 1_000), 1, 0, null),
                    new TraceBuild(new Build(null, null, null, 1_000, 1_000), 1, 0, null)),
                    builds.stream().filter(row -> row.requests() > 0).toList());
        }
    }

    @Test
    void rejectsInvalidCountsAndOmitsIncompleteOrOutOfWindowSamplesWithoutLosingRequests() {
        var row = new HashMap<String, Object>(Map.of("first_seen", 1_000_000_000L, "last_seen", 61_000_000_000L,
                "requests", 1, "errors", 1, "trace_id", "a".repeat(32), "span_id", "b".repeat(16)));
        when(executor.executeStrict(anyString())).thenReturn(List.of(row));
        var expected = new TraceBuild(new Build(null, null, null, 1_000, 61_000), 1, 1, null);
        assertEquals(List.of(expected), changes.traceBuilds(scope));
        for (long ns : List.of(999_999_999L, 61_000_000_001L)) {
            row.put("sample_ns", ns);
            assertEquals(List.of(expected), changes.traceBuilds(scope));
        }
        row.put("sample_ns", 1_000_000_000L);
        row.put("span_id", null);
        assertEquals(List.of(expected), changes.traceBuilds(scope));
        row.put("span_id", "b".repeat(16));
        row.put("errors", 0);
        assertNull(changes.traceBuilds(scope).getFirst().sample());
        row.put("errors", 2);
        assertThrows(IllegalStateException.class, () -> changes.traceBuilds(scope));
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
            String sql = GreptimeTraceSqlTestSupport.duckDbTypes(query).replace("first_value(", "first(")
                    .replace("table_catalog = 'greptime'", "table_catalog = current_database()");
            try (var statement = db.createStatement(); var rs = statement.executeQuery(sql)) {
                var rows = new ArrayList<Map<String, Object>>();
                while (rs.next()) {
                    var row = new HashMap<String, Object>();
                    for (int i = 1; i <= rs.getMetaData().getColumnCount(); i++) {
                        row.put(rs.getMetaData().getColumnLabel(i), rs.getObject(i));
                    }
                    if (query.contains("AS bucket_ns")) {
                        assertEquals(Set.of("bucket_ns", "requests", "errors", "p95_ms"), row.keySet());
                    } else if (query.contains(TRACE_TABLE_NAME) && !discovery) {
                        assertEquals(Set.of("version", "repository_url", "commit_sha", "first_seen", "last_seen",
                                "requests", "errors", "trace_id", "span_id", "sample_ns"), row.keySet());
                    } else if (!discovery) {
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
