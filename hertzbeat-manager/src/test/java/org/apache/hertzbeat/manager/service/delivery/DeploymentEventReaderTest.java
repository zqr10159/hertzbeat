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

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** Contract for untrusted native, structured CloudEvents and service.deployed payloads. */
class DeploymentEventReaderTest {
    private static final JsonMapper JSON = new JsonMapper();
    private static final String NATIVE = """
            {"eventId":"build-23","source":"/ci","time":1735689600000,
             "serviceName":"cart","version":"v1","status":"SUCCESS"}
            """;
    private static final String CLOUD = """
            {"specversion":"1.0","id":"build-23","source":"/ci","time":"2025-01-01T01:00:00+01:00",
             "type":"org.example.deployment","datacontenttype":"application/json",
             "data":{"serviceName":"cart","version":"v1","status":"SUCCESS"}}
            """;
    private static final String CD = """
            {"context":{"specversion":"0.5.0","id":"build-23","source":"/ci",
              "type":"dev.cdevents.service.deployed.0.3.0","timestamp":"2025-01-01T00:00:00Z"},
             "subject":{"id":"cart","content":{"environment":{"id":"prod"},"artifactId":"pkg:oci/cart@v1"}},
             "customData":{"version":"v1","serviceNamespace":"shop","commitSha":"abcdef0","ignored":"value"}}
            """;

    @Test
    void normalizesHexRevisionsToMatchRuntimeEvidenceAndReplays() throws IOException {
        var sha = "AbCd1234".repeat(5);
        var nativeEvent = read(nativeEvent().put("commitSha", sha).toString());
        assertThat(nativeEvent.commitSha()).isEqualTo("abcd1234".repeat(5));
        assertThat(read(CD.replace("abcdef0", "aBcDeF0"))).isEqualTo(read(CD));
    }

    @Test
    void nativeAndStructuredInputsShareTheSameIdentityAndDefaults() throws IOException {
        var event = read(NATIVE);
        assertThat(event).isEqualTo(new DeploymentEvent("build-23", "/ci", 1735689600000L, "cart", null,
                null, "v1", "SUCCESS", false, null, null, null, null, null, null, null, null));
        assertThat(read(CLOUD)).isEqualTo(event);
        assertThat(DeploymentEventReader.read(stream(CLOUD), true)).isEqualTo(event);
        assertThat(read(nativeEvent().putNull("environment").putNull("rollback").toString())).isEqualTo(event);
        assertThrows(ResponseStatusException.class, () -> DeploymentEventReader.read(stream(NATIVE), true));
    }

    @Test
    void preservesDistinctSourcePathsWhileNormalizingTheHost() throws IOException {
        String source = "https://ci.example/workflow";
        assertThat(read(nativeEvent().put("source", source).toString()).source()).isEqualTo(source);
        assertThat(read(CLOUD.replace("/ci", "https://CI.EXAMPLE:443/workflow/")).source()).isEqualTo(source + "/");
        assertThat(read(nativeEvent().put("source", "Build Pipeline").toString()).source()).isEqualTo("Build Pipeline");
        reject(CLOUD.replace("/ci", "Build Pipeline"));
    }

    @Test
    void acceptsStructuredJsonMediaTypesButRejectsInvalidCloudAttributes() throws IOException {
        var deployed = CLOUD.replace("application/json", "application/vnd.acme.deployment+json");
        assertThat(read(deployed)).isEqualTo(read(NATIVE));
        reject(CLOUD.replace("\"data\":", "\"subject\":false,\"data\":"));
        reject(CLOUD.replace("\"data\":", "\"subject\":\"\",\"data\":"));
        reject(CLOUD.replace("\"data\":", "\"extension\":2.5,\"data\":"));
        reject(CLOUD.replace("application/json", "application/*+json"));
        reject(CD.replace("\"context\":{", "\"context\":{\"workspaceId\":\"other\","));
        reject(CD.replace("\"subject\":{", "\"subject\":{\"workspace\":\"other\","));
        reject(CD.replace("\"environment\":{", "\"environment\":{\"workspace_id\":\"other\","));
    }

    @Test
    void retainsBoundedEvidenceAndNormalizesOnlySafeLinks() throws IOException {
        var event = read(nativeEvent().put("source", "https://CI.EXAMPLE:443/actions")
                .put("serviceNamespace", "Shop").put("environment", "prod").put("status", "FAILED")
                .put("rollback", true).put("repositoryUrl", "https://Git.Example/Org/Cart.git/")
                .put("commitSha", "a".repeat(40)).put("pullRequest", "123").put("pipelineId", "build/main")
                .put("runUrl", "https://CI.example:443/runs/23/").put("jobUrl", "https://ci.example/jobs/2")
                .put("deploymentUrl", "https://ci.example/releases/v1").put("artifact", "pkg:oci/cart@v1")
                .toString());
        assertThat(event).isEqualTo(new DeploymentEvent("build-23", "https://ci.example/actions", 1735689600000L,
                "cart", "Shop", "prod", "v1", "FAILED", true, "https://git.example/Org/Cart", "a".repeat(40),
                "123", "build/main", "https://ci.example/runs/23", "https://ci.example/jobs/2",
                "https://ci.example/releases/v1", "pkg:oci/cart@v1"));
    }

    @Test
    void keepsCdEventIdentityWithoutInferringServiceOrCommitFromArtifact() throws IOException {
        var expected = new DeploymentEvent("build-23", "/ci", 1735689600000L, "cart", "shop", "prod", "v1",
                "SUCCESS", false, null, "abcdef0", null, null, null, null, null, "pkg:oci/cart@v1");
        assertThat(read(CD)).isEqualTo(expected);
        var envelope = cdEnvelope();
        assertThat(read(envelope.toString())).isEqualTo(expected);
        var previous = (ObjectNode) JSON.readTree(CD);
        previous.remove("customData");
        var context = (ObjectNode) previous.get("context");
        context.remove("specversion");
        context.put("version", "0.4.1").put("type", "dev.cdevents.service.deployed.0.2.0")
                .put("timestamp", "2023-03-20T14:27:05.315384Z");
        var subject = (ObjectNode) previous.get("subject");
        subject.put("id", "service/cart").put("type", "service");
        String artifact = "pkg:oci/cart@sha256%3A" + "a".repeat(64);
        ((ObjectNode) subject.get("content")).put("artifactId", artifact);
        var event = read(previous.toString());
        assertThat(event.time()).isEqualTo(Instant.parse("2023-03-20T14:27:05.315384Z").toEpochMilli());
        assertThat(event.serviceName()).isEqualTo("service/cart");
        assertThat(event.version()).isEqualTo(artifact);
        assertThat(event.artifact()).isEqualTo(artifact);
        assertThat(event.commitSha()).isNull();
    }

    @Test
    void rejectsMissingOrMistypedFieldsAndUnknownNativeData() {
        for (String name : List.of("eventId", "source", "time", "serviceName", "version", "status")) {
            var event = nativeEvent();
            event.remove(name);
            reject(event.toString());
            reject(event.put(name, false).toString());
        }
        for (String name : List.of("workspaceId", "workspace_id", "workspace", "entityId", "token", "raw")) {
            reject(nativeEvent().put(name, "other").toString());
        }
        for (String name : List.of("serviceNamespace", "environment", "pipelineId", "serviceName")) {
            reject(nativeEvent().put(name, " ").toString());
            reject(nativeEvent().put(name, "a".repeat(129)).toString());
            reject(nativeEvent().put(name, "prod\n").toString());
        }
        reject(nativeEvent().put("eventId", "e".repeat(193)).toString());
        reject(nativeEvent().put("source", "s".repeat(257)).toString());
        reject(nativeEvent().put("version", "v".repeat(513)).toString());
        reject(nativeEvent().put("status", "OK").toString());
        reject(nativeEvent().put("rollback", "true").toString());
        reject(nativeEvent().put("commitSha", "../main").toString());
        reject(nativeEvent().put("pullRequest", 23).toString());
        reject(nativeEvent().put("pullRequest", "0").toString());
        reject(nativeEvent().put("pullRequest", "-12").toString());
        reject(nativeEvent().put("pipelineId", "release/../admin").toString());
        reject(nativeEvent().put("pipelineId", "release//admin").toString());
        reject(nativeEvent().put("time", 0).toString());
        reject(nativeEvent().put("time", 1.5).toString());
        reject(nativeEvent().put("time", Long.MAX_VALUE).toString());
        reject(nativeEvent().put("time", "1735689600000").toString());
        reject(NATIVE.replace("1735689600000", "18446744073709551617"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://git.example/org/cart", "file:///etc/passwd", "javascript:alert(1)",
            "//git.example/org/cart", "https://user:secret@git.example/org/cart", "https://git.example/a/../cart",
            "https://git.example/org/cart?token=secret", "https://git.example/org/cart#secret",
            "https://git.example/org/%252e%252e", "https://git.example/org\\cart", "https://git.example./org/cart"})
    void blocksCredentialAndAmbiguousUrlFormsInAllLinkFields(String value) {
        for (var field : List.of("repositoryUrl", "runUrl", "jobUrl", "deploymentUrl", "source")) {
            reject(nativeEvent().put(field, value).toString());
        }
    }

    @Test
    void refusesSecretsInOpaqueEvidenceAndNeverEchoesRejectedContent() {
        for (var field : List.of("eventId", "serviceName", "version", "artifact", "pipelineId")) {
            reject(nativeEvent().put(field, "https://user:secret@example.org/action?token=secret").toString());
        }
        reject(NATIVE + "{}");
        reject(NATIVE.replace("\"cart\"", "\"cart\",\"serviceName\":\"other\""));
        reject("[]");
        reject("[".repeat(30) + "]".repeat(30));
        reject("");
        reject("{\"secret\":");
        assertThat(assertThrows(ResponseStatusException.class,
                () -> read(" ".repeat(64 * 1024 + 1))).getStatusCode().value()).isEqualTo(413);
    }

    @Test
    void rejectsAmbiguousCloudEventsAndUnsupportedCdEventPredicates() {
        reject(CLOUD.replace("\"1.0\"", "\"0.3\""));
        reject(CLOUD.replace("2025-01-01T01:00:00+01:00", "2025-01-01"));
        reject(CLOUD.replace("application/json", "text/plain"));
        reject(CLOUD.replace("org.example.deployment", "dev.cdevents.service.published.0.3.0"));
        reject(CLOUD.replace("\"data\":", "\"data_base64\":\"e30=\",\"data\":"));
        reject(CLOUD.replace("\"data\":", "\"workspaceid\":\"other\",\"data\":"));
        reject(CLOUD.replace("\"data\":{", "\"data\":{\"eventId\":\"inner\","));
        reject(CLOUD.replace("\"data\":{", "\"data\":{\"workspaceId\":\"other\","));
        reject(CD.replace("service.deployed", "service.published"));
        reject(CD.replace("\"artifactId\"", "\"url\""));
        reject(CD.replace("\"prod\"", "null"));
        reject(CD.replace("\"0.5.0\"", "\"9.0.0\""));
        reject(CD.replace("\"customData\":{", "\"customData\":{\"workspaceId\":\"other\","));
        reject(CD.replace("\"customData\":{", "\"customData\":{\"status\":\"FAILED\","));
        for (var key : List.of("id", "subject", "source", "type", "time")) {
            String other = key.equals("time") ? "2025-01-01T00:00:00.000001Z" : "other";
            reject(cdEnvelope().put(key, other).toString());
        }
    }

    private static ObjectNode cdEnvelope() {
        var envelope = (ObjectNode) JSON.readTree(CLOUD);
        envelope.put("type", "dev.cdevents.service.deployed.0.3.0").put("subject", "cart");
        envelope.set("data", JSON.readTree(CD));
        return envelope;
    }

    private static ObjectNode nativeEvent() {
        return (ObjectNode) JSON.readTree(NATIVE);
    }

    private static ByteArrayInputStream stream(String body) {
        return new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8));
    }

    private static DeploymentEvent read(String body) throws IOException {
        return DeploymentEventReader.read(stream(body), false);
    }

    private static void reject(String body) {
        var failure = assertThrows(ResponseStatusException.class, () -> read(body));
        assertThat(failure.getStatusCode().value()).isEqualTo(400);
        assertThat(failure.getReason()).doesNotContain("secret");
    }
}
