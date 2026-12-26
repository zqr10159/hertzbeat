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

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.support.SurenessSubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.config.ApiTokenValidationFilter;
import org.apache.hertzbeat.manager.service.AccountService;
import org.apache.hertzbeat.manager.service.delivery.DeploymentHistory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

/** Verifies the HTTP binding with the request workspace interceptor and a synthetic Sureness identity. */
class DeploymentEventControllerTest {
    private static final String PATH = "/api/delivery/events";
    private static final String NATIVE = """
            {"eventId":"deploy","source":"ci","time":1735689600000,"serviceName":"api","version":"v2",
             "status":"STARTED"}
            """;
    private static final String CLOUD = """
            {"specversion":"1.0","id":"deploy","type":"org.example.deployment","source":"ci",
             "time":"2025-01-01T00:00:00Z","data":{"serviceName":"api","version":"v2","status":"STARTED"}}
            """;
    private final DeploymentHistory history = mock(DeploymentHistory.class);
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.standaloneSetup(new DeploymentEventController(history))
                .addInterceptors(new ApiTokenValidationFilter(mock(AccountService.class))).build();
    }

    @AfterEach
    void clear() {
        SurenessContextHolder.clear();
        AuthTokenRequestContext.clear();
    }

    @Test
    void onlyAnAuthenticatedAdministratorMaySubmitEvents() throws Exception {
        mvc.perform(post(PATH).contentType("application/json").content(NATIVE)).andExpect(status().isUnauthorized());
        bind("guest");
        mvc.perform(post(PATH).contentType("application/json").content(NATIVE)).andExpect(status().isForbidden());
        bind("admin");
        mvc.perform(post(PATH).header(AuthTokenScopes.WORKSPACE_ID_HEADER, "other")
                        .contentType("application/json").content(NATIVE))
                .andExpect(status().isForbidden());
        mvc.perform(post(PATH).queryParam("token", "redacted").contentType("application/json").content(NATIVE))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(history);
    }

    @Test
    void returnsOnlyTheReceiptAndDoesNotExposeThePayload() throws Exception {
        bind("admin");
        when(history.record(any())).thenAnswer(invocation -> {
            assertThat(AuthTokenRequestContext.currentAuthenticatedWorkspaceId()).isEqualTo("default");
            return new DeploymentHistory.Receipt("deploy", false);
        }).thenReturn(new DeploymentHistory.Receipt("deploy", true));
        mvc.perform(post(PATH).contentType("application/json").content(NATIVE))
                .andExpect(status().isOk()).andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.eventId").value("deploy"))
                .andExpect(jsonPath("$.data.duplicate").value(false))
                .andExpect(jsonPath("$.data.serviceName").doesNotExist());
        assertThat(AuthTokenRequestContext.currentAuthenticatedWorkspaceId()).isNull();
        mvc.perform(post(PATH).contentType("application/cloudevents+json;charset=UTF-8").content(CLOUD))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.duplicate").value(true));
    }

    @Test
    void enforcesMediaTypeAndPayloadBoundBeforeAnyWrite() throws Exception {
        bind("admin");
        mvc.perform(post(PATH).contentType("application/cloudevents+json").content(NATIVE))
                .andExpect(status().isBadRequest());
        mvc.perform(post(PATH).contentType("application/json").header("Ce-Id", "binary").content(NATIVE))
                .andExpect(status().isBadRequest());
        mvc.perform(post(PATH).contentType("application/json").content(NATIVE + " ".repeat(65536)))
                .andExpect(status().is(413));
        mvc.perform(post(PATH).contentType("text/plain").content(NATIVE)).andExpect(status().isUnsupportedMediaType());
        verifyNoInteractions(history);
    }

    @Test
    void distinguishesConflictingReplaysFromStorageOutagesWithoutExposingDetails() throws Exception {
        bind("admin");
        when(history.record(any())).thenThrow(new ResponseStatusException(HttpStatus.CONFLICT, "Conflict"))
                .thenThrow(new DataAccessResourceFailureException("secret"));
        mvc.perform(post(PATH).contentType("application/json").content(NATIVE))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.msg").value("Conflict"));
        var failure = mvc.perform(post(PATH).contentType("application/json").content(NATIVE))
                .andExpect(status().isServiceUnavailable()).andReturn();
        assertThat(failure.getResponse().getContentAsString()).doesNotContain("secret");
    }

    private void bind(String role) {
        SurenessContextHolder.bindSubject(new SurenessSubjectSum.Builder()
                .setPrincipal("sender").setRoles(List.of(role)).build());
    }
}
