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
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.pojo.dto.EntityDefinition;
import org.apache.hertzbeat.manager.pojo.dto.EntityDefinitionRequest;
import org.apache.hertzbeat.manager.pojo.dto.EntityDto;
import org.apache.hertzbeat.manager.service.entity.EntityCoreWriteModelService;
import org.apache.hertzbeat.manager.service.entity.EntityDefinitionDocumentParserService;
import org.apache.hertzbeat.manager.service.entity.EntityDefinitionDocumentRendererService;
import org.apache.hertzbeat.manager.service.entity.EntityDefinitionHertzbeatNormalizationService;
import org.apache.hertzbeat.manager.service.entity.EntityDefinitionMappingService;
import org.apache.hertzbeat.manager.service.entity.EntityRelationService;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceAccessService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class CodeLocationSettingsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String REPOSITORY = "https://github.com/acme/shop";
    private static final JsonNode REQUEST = JSON.readTree("""
            {"locations":[{"provider":"github","repositoryUrl":"https://github.com/acme/shop","paths":[]}],
             "pipelines":[{"id":"1234","url":"https://ci.example.org/jobs/build"}]}
            """);

    @ParameterizedTest
    @ValueSource(strings = {"yaml", "json"})
    void definitionRoundTripPreservesConfirmedLocationsAndPipelinesEvenWithoutOtherEvidence(String format) {
        var access = mock(EntityWorkspaceAccessService.class);
        var mapping = new EntityDefinitionMappingService(mock(EntityRelationService.class), access);
        var initial = CodeLocationSettings.replace(null, REQUEST);
        var stored = ObserveEntity.builder().id(15L).type("service").name("shop").hertzbeat(initial).build();
        var dto = new EntityDto();
        dto.setEntity(stored);
        var request = new EntityDefinitionRequest();
        request.setFormat(format);
        request.setContent(new EntityDefinitionDocumentRendererService()
                .renderDefinition(mapping.toEntityDefinition(dto), format));
        var record = new EntityDefinitionDocumentParserService().parseDefinitionRecords(request).getFirst();
        var definition = new EntityDefinition();
        new EntityDefinitionHertzbeatNormalizationService().attachDefinitionHertzbeat(definition, record, Map.of());
        var parsed = mapping.toEntityDto(definition, 15L, "team-a").getEntity();
        assertThat(CodeLocationSettings.read("team-a", 15, parsed.getHertzbeat()))
                .isEqualTo(CodeLocationSettings.read("team-a", 15, initial));
        new EntityCoreWriteModelService(access, mock(ObserveEntityDao.class)).applyEntityCore(stored, parsed, "manual");
        assertThat(stored.getHertzbeat().get("confirmedDelivery")).isEqualTo(initial.get("confirmedDelivery"));
    }

    @Test
    void keepsSourceRoutingIndependentOfTheSystemRunningThePipeline() {
        var request = JSON.readTree("""
                {"locations":[
                    {"provider":"git","repositoryUrl":"https://scm.example.org/org/team/product.git","paths":[]},
                    {"provider":"gitea","repositoryUrl":"https://code.example.org/team/product","paths":["src/**"]}],
                 "pipelines":[{"id":"ship","url":"https://ci.example.org/job/ship"}]}
                """);
        var saved = CodeLocationSettings.read("shipping", 8, CodeLocationSettings.replace(null, request));
        assertThat(saved.locations()).extracting(CodeLocationSettings.Location::provider).containsExactly("git", "gitea");
        assertThat(saved.locations().getFirst().repositoryUrl()).isEqualTo("https://scm.example.org/org/team/product");
        assertThat(saved.pipelines()).containsExactly(new CodeLocationSettings.Pipeline("ship", "https://ci.example.org/job/ship"));
        rejects(List.of(Map.of("provider", "gitea", "repositoryUrl", REPOSITORY, "paths", List.of())), List.of());
        rejects(List.of(Map.of("provider", "git", "repositoryUrl", "https://source.example.org/org/../app", "paths", List.of())), List.of());
    }

    @Test
    void scopesRevisionsToTheWorkspaceAndEntityAndHashesOnlyNormalizedConfirmations() {
        var stored = CodeLocationSettings.replace(null, REQUEST);
        var revision = CodeLocationSettings.read("team-a", 15, stored).revision();
        assertThat(CodeLocationSettings.read("team-b", 15, stored).revision()).isNotEqualTo(revision);
        assertThat(CodeLocationSettings.read("team-a", 16, stored).revision()).isNotEqualTo(revision);
        var reordered = JSON.readTree("""
                {"confirmedDelivery":{"pipelines":[{"url":"https://ci.example.org/jobs/build","id":"1234"}],
                  "locations":[{"paths":[],"repositoryUrl":"https://GitHub.com/acme/shop.git","provider":"github",
                                "id":"%s"}]},
                 "codeLocations":[{"repositoryURL":"https://github.com/acme/other"}],
                 "pipelines":{"fingerprints":["other"]}}
                """.formatted(stored.at("/confirmedDelivery/locations/0/id").asString()));
        assertThat(CodeLocationSettings.read("team-a", 15, reordered).revision()).isEqualTo(revision);
    }

    @Test
    void fullEntityWritesCannotGrantTrustReplayDeletedSettingsOrSilentlyDropThem() {
        var core = new EntityCoreWriteModelService(mock(EntityWorkspaceAccessService.class),
                mock(ObserveEntityDao.class));
        var initial = CodeLocationSettings.replace(null, REQUEST);
        var current = ObserveEntity.builder().id(15L).hertzbeat(initial).build();
        var update = ObserveEntity.builder().id(15L).hertzbeat(JsonUtil.fromJson("""
                {"logs":[{"query":"errors"}],"codeLocations":[{"repositoryURL":"https://github.com/acme/other"}]}
                """)).build();
        core.applyEntityCore(current, update, "manual");
        assertThat(current.getHertzbeat().at("/logs/0/query").asString()).isEqualTo("errors");
        assertThat(current.getHertzbeat().get("confirmedDelivery")).isEqualTo(initial.get("confirmedDelivery"));
        assertThat(update.getHertzbeat().has("confirmedDelivery")).isFalse();
        core.applyEntityCore(current, new ObserveEntity(), "manual");
        assertThat(current.getHertzbeat().get("confirmedDelivery")).isEqualTo(initial.get("confirmedDelivery"));
        assertThat(current.getHertzbeat().at("/logs/0/query").stringValue()).isEqualTo("errors");

        var untrusted = ObserveEntity.builder().hertzbeat(initial).build();
        assertThatThrownBy(() -> core.applyEntityCore(new ObserveEntity(), untrusted, "manual"))
                .isInstanceOf(IllegalArgumentException.class);
        var changed = CodeLocationSettings.replace(null, JSON.readTree("""
                {"locations":[],"pipelines":[{"id":"1234","url":"https://other.example.org/"}]}
                """));
        assertThatThrownBy(() -> core.applyEntityCore(current, ObserveEntity.builder().hertzbeat(changed).build(),
                "manual")).isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://github.com/acme/repo", "file:///etc/passwd", "javascript:alert(1)",
            "https://github.com@evil.example/acme/repo", "https://token:secret@github.com/acme/repo",
            "https://github.com/acme/repo?access_token=secret", "https://github.com/acme/repo#secret",
            "https://github.com/acme/repo/tree/main", "https://github.com/acme/%2e%2e",
            "https://github.com/acme/..", "https://github.com/acme//repo", "https://github.com/acme/repo\\x",
            "https://github.com./acme/repo", "https://gitlab.com/acme/repo", "https://github.com/acme",
            "https://github.com/acme/repo\n", "https://github.com/acme/repo%2f..",
            "https://github.com/acme/shop.git.git"})
    void rejectsUnsafeOrMismatchedRepositories(String url) {
        rejects(List.of(location("main", url, List.of())), List.of());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", ".", "../src", "src/../../config", "src//file", "/root", "\\path",
            "C:/private", "http://example.org", "src/%2e%2e/a", "src/\nfile", "src/./file"})
    void rejectsAbsoluteAmbiguousOrEscapingPaths(String path) {
        rejects(List.of(location("main", REPOSITORY, List.of(path))), List.of());
    }

    @Test
    void rejectsAmbiguousIdsProvidersAndOversizedSettings() {
        var one = location("first", REPOSITORY, List.of());
        rejects(List.of(one, location("second", REPOSITORY + ".git", List.of())), List.of());
        rejects(List.of(one, location("first", REPOSITORY + "2", List.of())), List.of());
        rejects(List.of(Map.of("repositoryUrl", REPOSITORY, "provider", "custom", "paths", List.of())), List.of());
        rejects(List.of(Map.of("repositoryUrl", REPOSITORY, "provider", "github")), List.of());
        rejects(List.of(location("../first", REPOSITORY, List.of())), List.of());
        rejects(List.of(location("first", REPOSITORY, List.of("a".repeat(513)))), List.of());
        var pipeline = Map.of("id", "first", "url", "https://ci.example.org/job");
        rejects(List.of(), List.of(pipeline, pipeline));
        rejects(List.of(), List.of(Map.of("id", " ", "url", "https://ci.example.org/job")));
        var full = JSON.valueToTree(Map.of("other", "界".repeat(21800)));
        assertThatThrownBy(() -> CodeLocationSettings.replace(full, REQUEST))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(full.has("confirmedDelivery")).isFalse();
        assertThatThrownBy(() -> CodeLocationSettings.replace(JSON.readTree("[]"), REQUEST))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void preservesSiblingRepositoriesOnDeleteAndNeverPromotesSuggestedMetadata() {
        var evidence = JSON.readTree("""
                {"codeLocations":[{"repositoryUrl":"https://github.com/acme/shop","provider":"github",
                                   "confirmed":true,"id":"spoofed","paths":["src/**"]}],
                 "pipelines":{"fingerprints":["ci:shop"],"url":"https://ci.example.org"}}
                """);
        var two = JSON.readTree("""
                {"locations":[{"id":"one","provider":"github","paths":[],
                               "repositoryUrl":"https://github.com/acme/shop"},
                              {"id":"two","provider":"gitlab","paths":["apps/shop/**"],
                               "repositoryUrl":"https://Git.example.org:8443/groups/team/shop.git"}],
                 "pipelines":[]}
                """);
        var after = CodeLocationSettings.delete(CodeLocationSettings.replace(evidence, two), "one");
        var view = CodeLocationSettings.read("team-a", 15, after);
        assertThat(view.locations()).containsExactly(new CodeLocationSettings.Location("two", "gitlab",
                "https://git.example.org:8443/groups/team/shop", List.of("apps/shop/**")));
        assertThat(view.pipelines()).isEmpty();
        assertThat(view.fingerprints()).containsExactly("ci:shop");
        assertThat(view.suggestions()).containsExactly(
                new CodeLocationSettings.Suggestion(REPOSITORY, List.of("src/**")));
        assertThat(CodeLocationSettings.delete(after, "two")).isEqualTo(evidence);
        assertThat(evidence.has("confirmedDelivery")).isFalse();
    }

    private Map<String, Object> location(String id, String url, List<String> paths) {
        return Map.of("id", id, "provider", "github", "repositoryUrl", url, "paths", paths);
    }

    private void rejects(List<?> locations, List<?> pipelines) {
        JsonNode input = JSON.valueToTree(Map.of("locations", locations, "pipelines", pipelines));
        assertThatThrownBy(() -> CodeLocationSettings.replace(null, input))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
