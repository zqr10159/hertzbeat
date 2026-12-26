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

import static org.apache.hertzbeat.common.constants.CommonConstants.SUCCESS_CODE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;
import static org.springframework.http.HttpHeaders.IF_MATCH;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.subject.PrincipalMap;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.manager.config.ApiTokenValidationFilter;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.pojo.dto.EntityManagementPatch;
import org.apache.hertzbeat.manager.service.AccountService;
import org.apache.hertzbeat.manager.service.delivery.CodeLocationService;
import org.apache.hertzbeat.manager.service.entity.EntityCoreWriteModelService;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceAccessService;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.AuditorAware;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.SharedEntityManagerCreator;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

@SpringJUnitConfig(EntityCodeLocationControllerTest.Fixture.class)
class EntityCodeLocationControllerTest {

    private static final String URL = "/api/entities/42/code-locations";
    private static final String SAVE = """
            {"locations":[{"provider":"github","repositoryUrl":"https://GitHub.com/acme/checkout.git/",
                           "paths":["services/checkout/**","shared/*.java"]}],
             "pipelines":[{"id":"buildkite:checkout","url":"https://CI.example.org/acme/checkout/"}]}
            """;
    private static final String CLEAR = """
            {"locations":[],"pipelines":[]}
            """;
    private static final JsonNode METADATA = JsonUtil.fromJson("""
            {"codeLocations":[{"repositoryURL":"https://github.com/acme/catalog.git","paths":["catalog/**"]},
                              {"repositoryUrl":"https://gitlab.com/acme/group/other"},
                              {"repositoryURL":"https://name:secret@example.org/acme/private"},
                              {"repositoryURL":"https://example.org/acme/project?token=secret"}],
             "pipelines":{"fingerprints":["buildkite:checkout","buildkite:checkout"],"other":true},
             "logs":[{"name":"Errors","query":"level:error"}],"events":[{"query":"deploy"}],
             "performanceData":{"tags":["one"]},"custom":{"unmodeled":[1,2,3]}}
            """);

    @Autowired
    private EntityCodeLocationController controller;
    @Autowired
    private EntityManager entities;
    @Autowired
    private JpaTransactionManager transactions;
    @Autowired
    private EntityCoreWriteModelService core;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team-a");
        AuthTokenRequestContext.bindWorkspaceId("team-a");
        mvc = MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(new GlobalExceptionHandler()).build();
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            entities.createQuery("delete from ObserveEntity").executeUpdate();
            entities.persist(entity(42L, "team-a", METADATA.deepCopy()));
            entities.persist(entity(43L, "team-b", METADATA.deepCopy()));
            entities.persist(entity(44L, "team-a", null));
        });
    }

    @AfterEach
    void clearWorkspace() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void keepsEvidenceSeparateAndPreservesMetadataAcrossCommittedWrites() throws Exception {
        mvc.perform(get(URL)).andExpect(status().isOk()).andExpect(jsonPath("$.code").value((int) SUCCESS_CODE))
                .andExpect(jsonPath("$.data.locations").isEmpty()).andExpect(jsonPath("$.data.pipelines").isEmpty())
                .andExpect(jsonPath("$.data.suggestions", hasSize(2)))
                .andExpect(jsonPath("$.data.suggestions[0].repositoryUrl").value("https://github.com/acme/catalog"))
                .andExpect(jsonPath("$.data.suggestions[0].paths[0]").value("catalog/**"))
                .andExpect(jsonPath("$.data.suggestions[1].paths").isEmpty())
                .andExpect(jsonPath("$.data.fingerprints", hasSize(1)))
                .andExpect(jsonPath("$.data.fingerprints[0]").value("buildkite:checkout"))
                .andExpect(content().string(not(containsString("secret"))));

        String body = mvc.perform(put(URL).contentType(APPLICATION_JSON).content(SAVE)).andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value((int) SUCCESS_CODE))
                .andExpect(jsonPath("$.data.locations[0].repositoryUrl").value("https://github.com/acme/checkout"))
                .andExpect(jsonPath("$.data.locations[0].paths[1]").value("shared/*.java"))
                .andExpect(jsonPath("$.data.pipelines[0].url").value("https://ci.example.org/acme/checkout"))
                .andReturn().getResponse().getContentAsString();
        String id = JsonUtil.fromJson(body).at("/data/locations/0/id").asString();
        assertThat(id).isNotBlank();
        mvc.perform(get(URL)).andExpect(status().isOk()).andExpect(content().json(body));
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(SAVE))
                .andExpect(jsonPath("$.data.locations[0].id").value(id));
        String edit = SAVE.replace("\"provider\"", "\"id\":\"" + id + "\",\"provider\"")
                .replace("github", "gitlab").replace("GitHub.com/acme", "git.example.org/group/acme");
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(edit)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.locations[0].id").value(id))
                .andExpect(jsonPath("$.data.locations[0].provider").value("gitlab"));
        mvc.perform(delete(URL + "/{id}", id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.locations").isEmpty())
                .andExpect(jsonPath("$.data.pipelines[0].id").value("buildkite:checkout"))
                .andExpect(jsonPath("$.data.suggestions", hasSize(2)));
        mvc.perform(delete(URL + "/{id}", id)).andExpect(status().isNotFound());
        mvc.perform(get(URL)).andExpect(jsonPath("$.data.pipelines", hasSize(1)));
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(CLEAR)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.pipelines").isEmpty());
        ObserveEntity stored = entities.find(ObserveEntity.class, 42L);
        assertThat(stored.getHertzbeat()).isEqualTo(METADATA);
        assertThat(stored.getLabels()).isEqualTo(Map.of("team", "checkout"));
        assertThat(stored.getName()).isEqualTo("checkout-42");
    }

    @Test
    void checksTheOriginalRevisionBeforeReplacingOrDeletingEvenIfTheLocationIsAlreadyGone() throws Exception {
        var initial = settings(get(URL));
        var saved = settings(put(URL).header(IF_MATCH, tag(initial)).contentType(APPLICATION_JSON).content(SAVE));
        assertThat(tag(saved)).isNotEqualTo(tag(initial));
        assertThat(settings(get(URL))).isEqualTo(saved);
        assertThat(settings(put(URL).contentType(APPLICATION_JSON).content(SAVE))).isEqualTo(saved);
        String location = URL + "/" + saved.at("/locations/0/id").asString();
        var edited = settings(put(URL).header(IF_MATCH, tag(saved)).contentType(APPLICATION_JSON)
                .content(SAVE.replace("CI.example.org", "new.example.org")));
        assertThat(tag(edited)).isNotEqualTo(tag(saved));
        mvc.perform(put(URL).header(IF_MATCH, tag(saved)).contentType(APPLICATION_JSON).content(CLEAR))
                .andExpect(status().isPreconditionFailed());
        mvc.perform(delete(location).header(IF_MATCH, tag(saved))).andExpect(status().isPreconditionFailed());
        assertThat(settings(get(URL))).isEqualTo(edited);
        var removed = settings(delete(location).header(IF_MATCH, tag(edited)));
        assertThat(tag(removed)).isNotEqualTo(tag(edited));
        assertThat(removed.path("locations").isEmpty()).isTrue();
        assertThat(removed.path("pipelines")).isEqualTo(edited.path("pipelines"));
        mvc.perform(delete(location).header(IF_MATCH, tag(edited))).andExpect(status().isPreconditionFailed());
        mvc.perform(delete(location).header(IF_MATCH, tag(removed))).andExpect(status().isNotFound());
        mvc.perform(put(URL).header(IF_MATCH, tag(edited)).contentType(APPLICATION_JSON).content(SAVE))
                .andExpect(status().isPreconditionFailed());
        assertThat(settings(get(URL))).isEqualTo(removed);
        assertThat(tag(settings(put(URL).contentType(APPLICATION_JSON).content(CLEAR)))).isEqualTo(tag(initial));
    }

    @Test
    void onlyOneConcurrentWriterCanCommitAgainstTheSameRevision() throws Exception {
        var original = tag(settings(get(URL)));
        var start = new CyclicBarrier(2);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> concurrentSave(start, original, SAVE));
            var second = pool.submit(() -> concurrentSave(start, original, SAVE.replace("checkout", "shipping")));
            var a = first.get(15, TimeUnit.SECONDS);
            var b = second.get(15, TimeUnit.SECONDS);
            assertThat(new int[] {a.getStatus(), b.getStatus()}).containsExactlyInAnyOrder(200, 412);
            var winner = a.getStatus() == 200 ? a : b;
            assertThat(settings(get(URL))).isEqualTo(JsonUtil.fromJson(winner.getContentAsString()).path("data"));
        }
    }

    private MockHttpServletResponse concurrentSave(CyclicBarrier start, String revision, String body) throws Exception {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team-a");
        AuthTokenRequestContext.bindWorkspaceId("team-a");
        try {
            start.await(10, TimeUnit.SECONDS);
            return mvc.perform(put(URL).header(IF_MATCH, revision).contentType(APPLICATION_JSON).content(body))
                    .andReturn().getResponse();
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    @Test
    void rejectsForeignAndWrongEntityRevisionsWithoutDisclosingAnotherWorkspace() throws Exception {
        String other = "/api/entities/43/code-locations";
        String empty = "/api/entities/44/code-locations";
        var revision = tag(settings(get(URL)));
        mvc.perform(put(empty).header(IF_MATCH, revision).contentType(APPLICATION_JSON).content(SAVE))
                .andExpect(status().isPreconditionFailed());
        mvc.perform(put(other).header(IF_MATCH, revision).contentType(APPLICATION_JSON).content(SAVE))
                .andExpect(status().isNotFound());
        mvc.perform(delete(other + "/repo").header(IF_MATCH, revision)).andExpect(status().isNotFound());
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team-b");
        AuthTokenRequestContext.bindWorkspaceId("team-b");
        mvc.perform(put(other).header(IF_MATCH, revision).contentType(APPLICATION_JSON).content(SAVE))
                .andExpect(status().isPreconditionFailed());
        assertThat(entities.find(ObserveEntity.class, 43L).getHertzbeat()).isEqualTo(METADATA);
        assertThat(entities.find(ObserveEntity.class, 44L).getHertzbeat()).isNull();
    }

    @Test
    void neverTreatsMalformedOrMultipleTagsAsUnconditional() throws Exception {
        var saved = settings(put(URL).contentType(APPLICATION_JSON).content(SAVE));
        String location = URL + "/" + saved.at("/locations/0/id").asString();
        String tag = tag(saved);
        for (String invalid : new String[] {"", "*", "\"short\"", saved.path("revision").asString(),
                "W/" + tag, tag + ", " + tag, "\"" + "a".repeat(63) + "z\""}) {
            mvc.perform(put(URL).header(IF_MATCH, invalid).contentType(APPLICATION_JSON).content(CLEAR))
                    .andExpect(status().isBadRequest());
            mvc.perform(delete(location).header(IF_MATCH, invalid)).andExpect(status().isBadRequest());
        }
        mvc.perform(delete(location).header(IF_MATCH, tag, tag)).andExpect(status().isBadRequest());
        assertThat(settings(get(URL))).isEqualTo(saved);
    }

    @ParameterizedTest
    @ValueSource(strings = {"full", "patch", "status"})
    void ordinaryEntityWritesDoNotRestoreStaleConfirmationsOrInvalidateTheWinner(String operation) throws Exception {
        var initial = settings(put(URL).contentType(APPLICATION_JSON).content(SAVE));
        var winner = new TransactionTemplate(transactions).execute(status -> {
            var stale = entities.find(ObserveEntity.class, 42L);
            var concurrent = new TransactionTemplate(transactions);
            concurrent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            var latest = concurrent.execute(inner -> {
                try {
                    return settings(put(URL).header(IF_MATCH, tag(initial)).contentType(APPLICATION_JSON)
                            .content(SAVE.replace("shared/*.java", "shared/**")));
                } catch (Exception ex) {
                    throw new AssertionError(ex);
                }
            });
            switch (operation) {
                case "full" -> core.saveEntityCore(stale, entity(42, "team-a", JsonUtil.fromJson("""
                        {"pipelines":{"fingerprints":["catalog:other"]},"custom":{"keep":true}}
                        """)), "manual");
                case "patch" -> {
                    var patch = new EntityManagementPatch();
                    patch.put("description", "updated");
                    core.saveEntityManagement(stale, patch);
                }
                case "status" -> core.persistStatus(stale, "critical");
                default -> throw new AssertionError(operation);
            }
            return latest;
        });
        assertThat(tag(winner)).isNotEqualTo(tag(initial));
        assertThat(tag(settings(get(URL)))).isEqualTo(tag(winner));
        var updated = entities.find(ObserveEntity.class, 42L);
        assertThat(updated.getHertzbeat().has("revision")).isFalse();
        assertThat(updated.getHertzbeat().get("confirmedDelivery").has("revision")).isFalse();
        var cleared = settings(put(URL).header(IF_MATCH, tag(winner)).contentType(APPLICATION_JSON).content(CLEAR));
        var afterClear = entities.find(ObserveEntity.class, 42L);
        switch (operation) {
            case "full" -> {
                assertThat(afterClear.getHertzbeat().at("/custom/keep").asBoolean()).isTrue();
                assertThat(cleared.at("/fingerprints/0").asString()).isEqualTo("catalog:other");
            }
            case "patch" -> assertThat(afterClear.getDescription()).isEqualTo("updated");
            case "status" -> assertThat(afterClear.getStatus()).isEqualTo("critical");
            default -> throw new AssertionError(operation);
        }
    }

    @Test
    void rejectsStaleEntityReplayAfterRepositoryRemoval() throws Exception {
        var saved = settings(put(URL).contentType(APPLICATION_JSON).content(SAVE));
        var stale = entities.find(ObserveEntity.class, 42L);
        var replay = entity(42, "team-a", stale.getHertzbeat().deepCopy());
        var removed = settings(delete(URL + "/{id}", saved.at("/locations/0/id").asString())
                .header(IF_MATCH, tag(saved)));
        assertThatThrownBy(() -> core.saveEntityCore(stale, replay, "manual"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(settings(get(URL))).isEqualTo(removed);
    }

    private JsonNode settings(RequestBuilder request) throws Exception {
        var body = mvc.perform(request).andExpect(status().isOk()).andExpect(jsonPath("$.code").value((int) SUCCESS_CODE))
                .andReturn().getResponse().getContentAsString();
        var data = JsonUtil.fromJson(body).path("data");
        assertThat(data.path("revision").asString()).matches("[a-f0-9]{64}");
        return data;
    }

    private static String tag(JsonNode settings) {
        return "\"" + settings.path("revision").asString() + "\"";
    }

    @Test
    void updatingDeliverySettingsDoesNotRewriteIndependentCatalogColumnsThroughTheirConverters() throws Exception {
        // A NULL catalog link column reads back as an empty list. A full ORM update would rewrite it as "[]".
        var query = "select count(e) from ObserveEntity e where e.id = 42 and e.links is null";
        assertThat(entities.createQuery(query, Long.class).getSingleResult()).isOne();
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(SAVE)).andExpect(status().isOk());
        assertThat(entities.createQuery(query, Long.class).getSingleResult()).isOne();
        var saved = entities.find(ObserveEntity.class, 42L);
        assertThat(saved.getModifier()).isEqualTo("catalog-admin");
        assertThat(saved.getGmtUpdate()).isNotNull();
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(SAVE)).andExpect(status().isOk());
        assertThat(entities.find(ObserveEntity.class, 42L).getGmtUpdate()).isEqualTo(saved.getGmtUpdate());
    }

    @Test
    void supportsEmptyMetadataAndRejectsUnboundAndForeignWorkspaces() throws Exception {
        String empty = "/api/entities/44/code-locations";
        mvc.perform(get(empty)).andExpect(status().isOk()).andExpect(jsonPath("$.data.locations").isEmpty())
                .andExpect(jsonPath("$.data.pipelines").isEmpty()).andExpect(jsonPath("$.data.suggestions").isEmpty())
                .andExpect(jsonPath("$.data.fingerprints").isEmpty());
        mvc.perform(put(empty).contentType(APPLICATION_JSON).content(CLEAR)).andExpect(status().isOk());
        assertThat(entities.find(ObserveEntity.class, 44L).getHertzbeat()).isNull();
        mvc.perform(put(empty).contentType(APPLICATION_JSON).content(SAVE)).andExpect(status().isOk());
        mvc.perform(get(empty)).andExpect(jsonPath("$.data.locations", hasSize(1)));
        mvc.perform(put(empty).contentType(APPLICATION_JSON).content(CLEAR)).andExpect(status().isOk());
        assertThat(entities.find(ObserveEntity.class, 44L).getHertzbeat()).isNull();
        for (long other : new long[] {43, 999}) {
            String url = "/api/entities/" + other + "/code-locations";
            mvc.perform(get(url)).andExpect(status().isNotFound());
            mvc.perform(put(url).contentType(APPLICATION_JSON).content(SAVE)).andExpect(status().isNotFound());
            mvc.perform(delete(url + "/other")).andExpect(status().isNotFound());
        }
        assertThat(entities.find(ObserveEntity.class, 43L).getHertzbeat()).isEqualTo(METADATA);
        AuthTokenRequestContext.clear();
        mvc.perform(get(URL)).andExpect(status().isForbidden());
        AuthTokenRequestContext.bindWorkspaceId("team-a");
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(SAVE)).andExpect(status().isForbidden());
        mvc.perform(delete(URL + "/other")).andExpect(status().isForbidden());
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{}", "[]", "{\"locations\":[]}", "{\"pipelines\":[]}", "{\"locations\":null,\"pipelines\":[]}",
            "{\"locations\":[{\"secret\":\"private\"}],\"locations\":[],\"pipelines\":[]}",
            "{\"locations\":[],\"pipelines\":[]}{}", "{\"secret\":",
            "{\"locations\":[],\"pipelines\":[],\"workspaceId\":\"team-b\"}",
            "{\"locations\":[],\"pipelines\":[],\"revision\":\"untrusted\"}",
            "{\"locations\":[],\"pipelines\":[{\"id\":42,\"url\":\"https://ci.example.org/\"}]}",
            "{\"locations\":[],\"pipelines\":[{\"id\":\"a\",\"url\":\"https://ci.example/\",\"token\":\"secret\"}]}",
            "{\"locations\":[],\"pipelines\":[{\"id\":\"a\",\"url\":\"https://ci.example.org/?token=secret\"}]}",
            "{\"locations\":[],\"pipelines\":[{\"id\":\"a\",\"url\":\"https://ci.example.org/a/%2e%2e/b\"}]}"
    })
    void rejectsIncompleteOrUntrustedReplacementsWithoutClearingState(String invalid) throws Exception {
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(SAVE)).andExpect(status().isOk());
        var before = entities.find(ObserveEntity.class, 42L).getHertzbeat();
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(invalid)).andExpect(status().isBadRequest())
                .andExpect(content().string(not(containsString("secret"))));
        assertThat(entities.find(ObserveEntity.class, 42L).getHertzbeat()).isEqualTo(before);
    }

    @Test
    void rejectsOversizedRequestsAndInvalidEntityIds() throws Exception {
        mvc.perform(put(URL).contentType(APPLICATION_JSON).content(" ".repeat(65536) + CLEAR))
                .andExpect(status().is(413));
        mvc.perform(get("/api/entities/0/code-locations")).andExpect(status().isBadRequest());
        assertThat(entities.find(ObserveEntity.class, 42L).getHertzbeat()).isEqualTo(METADATA);
    }

    @Test
    void bindsTheAuthenticatedWorkspaceAndRejectsOverridingHeadersAndQueryParameters() throws Exception {
        var filter = new ApiTokenValidationFilter(mock(AccountService.class));
        var secured = MockMvcBuilders.standaloneSetup(controller).addInterceptors(filter).build();
        var subject = mock(SubjectSum.class);
        var principal = mock(PrincipalMap.class);
        when(subject.getPrincipalMap()).thenReturn(principal);
        when(principal.getPrincipal(AuthTokenScopes.CLAIM_WORKSPACE_ID)).thenReturn("team-a");
        try (var context = mockStatic(SurenessContextHolder.class)) {
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            secured.perform(get(URL)).andExpect(status().isOk());
            secured.perform(get(URL).param("workspaceId", "team-b")).andExpect(status().isForbidden());
            secured.perform(put(URL).contentType(APPLICATION_JSON).content(SAVE)
                            .header(AuthTokenScopes.WORKSPACE_ID_HEADER, "team-b"))
                    .andExpect(status().isForbidden());
            secured.perform(delete(URL + "/one").param("workspace_id", "team-b")).andExpect(status().isForbidden());
        }
        assertThat(AuthTokenRequestContext.currentAuthenticatedWorkspaceId()).isNull();
        assertThat(entities.find(ObserveEntity.class, 42L).getHertzbeat()).isEqualTo(METADATA);
    }

    private static ObserveEntity entity(long id, String workspace, JsonNode metadata) {
        return ObserveEntity.builder().id(id).workspaceId(workspace).name("checkout-" + id).type("service")
                .status("unknown").source("manual").labels(Map.of("team", "checkout")).hertzbeat(metadata).build();
    }

    @EnableTransactionManagement
    @Import({CodeLocationService.class, EntityCodeLocationController.class})
    static class Fixture {
        @Bean
        EntityCoreWriteModelService entityCoreWriteModelService(EntityManager entities) {
            var access = mock(EntityWorkspaceAccessService.class);
            when(access.resolveWriteWorkspaceId("team-a", "team-a")).thenReturn("team-a");
            var dao = mock(ObserveEntityDao.class);
            when(dao.save(any(ObserveEntity.class))).thenAnswer(call -> entities.merge(call.getArgument(0)));
            return new EntityCoreWriteModelService(access, dao);
        }

        @Bean
        AuditorAware<String> auditor() {
            return () -> Optional.of("catalog-admin");
        }

        @Bean
        EntityManagerFactory entityManagerFactory() {
            return new Configuration().addAnnotatedClass(ObserveEntity.class)
                    .setProperty("hibernate.connection.url", "jdbc:h2:mem:code-locations-" + UUID.randomUUID())
                    .setProperty("hibernate.hbm2ddl.auto", "create-drop").buildSessionFactory();
        }

        @Bean
        EntityManager entityManager(EntityManagerFactory factory) {
            return SharedEntityManagerCreator.createSharedEntityManager(factory);
        }

        @Bean
        JpaTransactionManager transactions(EntityManagerFactory factory) {
            return new JpaTransactionManager(factory);
        }
    }
}
