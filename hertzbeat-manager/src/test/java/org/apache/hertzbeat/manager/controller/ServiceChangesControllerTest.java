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

package org.apache.hertzbeat.manager.controller;

import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.dao.ServiceChangeCatalogDao;
import org.apache.hertzbeat.manager.service.delivery.DeploymentEvent;
import org.apache.hertzbeat.manager.service.delivery.DeploymentHistory;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangeResolver;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityMonitorBindQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityMonitorQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceQueryService;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Build;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Failure;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.TraceBuild;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Bucket;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ServiceChangesControllerTest {
    private static final String PATH = "/api/entities/services/observations/context/changes";

    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void serializesRealScopedHistoryWithNumericBucketTimesAndNoCrossWorkspaceOrSiblingEntries() throws Exception {
        var url = "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL";
        try (var dataSource = new SingleConnectionDataSource(url, true)) {
            var jdbc = new JdbcTemplate(dataSource);
            Path root = Files.isDirectory(Path.of("hertzbeat-startup")) ? Path.of("") : Path.of("..");
            String sql = Files.readString(root.resolve("hertzbeat-startup/src/main/resources/db/migration/"
                    + "h2/V200__create_entity_foundation.sql"));
            int start = sql.indexOf("CREATE TABLE hzb_deployment_event (");
            jdbc.execute(sql.substring(start, sql.indexOf(';', start)));
            var history = new DeploymentHistory(jdbc);
            AuthTokenRequestContext.bindAuthenticatedWorkspaceId("other");
            history.record(event(4_000, "prod", "SUCCESS"));
            AuthTokenRequestContext.bindAuthenticatedWorkspaceId("store");
            AuthTokenRequestContext.bindWorkspaceId("store");
            history.record(event(500, "prod", "SUCCESS"));
            history.record(event(999, "prod", "FAILED"));
            history.record(event(1_000, "prod", "STARTED"));
            history.record(event(2_000, "stage", "SUCCESS"));
            history.record(event(3_000, "prod", "SUCCESS"));
            var resolver = new ServiceChangeResolver(mock(EntityWorkspaceQueryService.class),
                    mock(EntityIdentityQueryService.class), mock(ServiceChangeCatalogDao.class),
                    mock(EntityMonitorQueryService.class), mock(EntityMonitorBindQueryService.class), history);
            var telemetry = mock(GreptimeServiceChanges.class);
            when(telemetry.trend(any())).thenReturn(List.of(new Bucket(1_000, 9, 2, 3.5, null)));
            String repository = "https://git.example/shop/cart";
            String sha = "a".repeat(40);
            var failure = new Failure("b".repeat(32), "c".repeat(16), 3_001_999_999L);
            when(telemetry.traceBuilds(any())).thenReturn(List.of(
                    new TraceBuild(new Build("build-3000", repository + ".git", sha, 3_000, 5_000), 7, 2, failure),
                    new TraceBuild(new Build(null, repository + "#unsafe", sha, 1_000, 2_000), 2, 0, null)));
            var beans = new StaticListableBeanFactory();
            beans.addBean("telemetry", telemetry);
            var service = new ServiceChangesService(resolver, history,
                    beans.getBeanProvider(GreptimeServiceChanges.class));
            var mvc = MockMvcBuilders.standaloneSetup(new ServiceChangesController(service))
                    .setControllerAdvice(new GlobalExceptionHandler()).build();

            mvc.perform(get(PATH).param("start", "1000").param("end", "5000").param("serviceName", "cart")
                            .param("serviceNamespace", "shop").param("environment", "prod")
                            .param("workspaceId", "other"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value((int) CommonConstants.SUCCESS_CODE))
                    .andExpect(jsonPath("$.data.workspaceId").value("store"))
                    .andExpect(jsonPath("$.data.state").value("ready"))
                    .andExpect(jsonPath("$.data.identity.serviceName").value("cart"))
                    .andExpect(jsonPath("$.data.start").value(1_000))
                    .andExpect(jsonPath("$.data.end").value(5_000))
                    .andExpect(jsonPath("$.data.events.length()").value(2))
                    .andExpect(jsonPath("$.data.events[0].time").value(3_000))
                    .andExpect(jsonPath("$.data.events[1].status").value("STARTED"))
                    .andExpect(jsonPath("$.data.previous.time").value(500))
                    .andExpect(jsonPath("$.data.versions").isArray())
                    .andExpect(jsonPath("$.data.requestGroups").isArray())
                    .andExpect(jsonPath("$.data.requestGroups.length()").value(2))
                    .andExpect(jsonPath("$.data.requestGroups[0].version").value("build-3000"))
                    .andExpect(jsonPath("$.data.requestGroups[0].repositoryUrl").value(repository))
                    .andExpect(jsonPath("$.data.requestGroups[0].commitSha").value(sha))
                    .andExpect(jsonPath("$.data.requestGroups[0].requests").value(7))
                    .andExpect(jsonPath("$.data.requestGroups[0].errors").value(2))
                    .andExpect(jsonPath("$.data.requestGroups[0].sample.traceId").value(failure.traceId()))
                    .andExpect(jsonPath("$.data.requestGroups[0].sample.spanId").value(failure.spanId()))
                    .andExpect(jsonPath("$.data.requestGroups[0].sample.sampleTime").value(3_001))
                    .andExpect(jsonPath("$.data.requestGroups[1].version").value(nullValue()))
                    .andExpect(jsonPath("$.data.requestGroups[1].repositoryUrl").value(nullValue()))
                    .andExpect(jsonPath("$.data.requestGroups[1].commitSha").value(nullValue()))
                    .andExpect(jsonPath("$.data.requestGroups[1].requests").value(2))
                    .andExpect(jsonPath("$.data.requestGroups[1].errors").value(0))
                    .andExpect(jsonPath("$.data.requestGroups[1].sample").value(nullValue()))
                    .andExpect(jsonPath("$.data.monitors").isArray())
                    .andExpect(jsonPath("$.data.deployments").isArray())
                    .andExpect(jsonPath("$.data.candidates").isArray())
                    .andExpect(jsonPath("$.data.trend[0].time").value(1_000))
                    .andExpect(jsonPath("$.data.trend[0].start").doesNotExist())
                    .andExpect(jsonPath("$.data.trend[0].latencyP95Ms").value(3.5));
            mvc.perform(get(PATH).param("start", "1000").param("end", "5000")
                            .param("serviceName", "cart").param("resolve", "true"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.state").value("ambiguous"))
                    .andExpect(jsonPath("$.data.requestGroups").isArray())
                    .andExpect(jsonPath("$.data.requestGroups").isEmpty())
                    .andExpect(jsonPath("$.data.candidates.length()").value(2))
                    .andExpect(jsonPath("$.data.events").isEmpty());
            when(telemetry.traceBuilds(any())).thenThrow(new IllegalStateException("trace read failed"));
            mvc.perform(get(PATH).param("start", "1000").param("end", "5000").param("serviceName", "cart")
                            .param("serviceNamespace", "shop").param("environment", "prod"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.telemetry").value("unavailable"))
                    .andExpect(jsonPath("$.data.requestGroups").isArray())
                    .andExpect(jsonPath("$.data.requestGroups").isEmpty())
                    .andExpect(jsonPath("$.data.trend[0].requests").value(9));
            mvc.perform(get(PATH).param("start", "1000").param("end", "5000")).andExpect(status().isBadRequest());
            mvc.perform(get(PATH).param("serviceName", "cart")).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value((int) CommonConstants.FAIL_CODE));
            mvc.perform(get(PATH).param("start", "1000").param("end", "5000").param("entityId", "bad"))
                    .andExpect(status().isBadRequest());
            jdbc.execute("DROP TABLE hzb_deployment_event");
            mvc.perform(get(PATH).param("start", "1000").param("end", "5000").param("serviceName", "cart"))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.code").value((int) CommonConstants.FAIL_CODE));
        }
    }

    private static DeploymentEvent event(long time, String environment, String status) {
        return new DeploymentEvent("run-" + time, "ci", time, "cart", "shop", environment, "build-" + time,
                status, false, null, null, null, "build", null, null, null, null);
    }
}
