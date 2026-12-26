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

import static org.apache.hertzbeat.manager.service.delivery.DeploymentEventReader.optional;
import static org.apache.hertzbeat.manager.service.delivery.DeploymentEventReader.require;
import static org.apache.hertzbeat.manager.service.delivery.DeploymentEventReader.required;
import static org.apache.hertzbeat.manager.service.delivery.DeploymentEventReader.text;

import java.net.URI;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.MediaType;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** Maps structured CloudEvents 1.0 and CDEvents service.deployed to the native deployment fields. */
final class DeploymentEnvelopes {
    private static final String DEPLOYED_02 = "dev.cdevents.service.deployed.0.2.0";
    private static final String DEPLOYED_03 = "dev.cdevents.service.deployed.0.3.0";
    private static final Set<String> CD_FIELDS = Set.of("context", "subject", "customData", "customDataContentType");
    private static final Set<String> CUSTOM_FIELDS = Set.of("serviceNamespace", "version", "rollback",
            "repositoryUrl", "commitSha", "pullRequest", "pipelineId", "runUrl", "jobUrl", "deploymentUrl");
    private static final Set<String> CD_IDENTITY = Set.of("eventId", "source", "time", "serviceName",
            "environment", "artifact", "status");
    private static final Set<String> WORKSPACE_FIELDS =
            Set.of("workspace", "workspaceId", "workspace_id", "workspaceid");
    private static final Pattern CLOUD_ATTRIBUTE = Pattern.compile("[a-z0-9]+");
    private static final Pattern TIMESTAMP = Pattern.compile(
            "[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\\.[0-9]{1,9})?(?:[Zz]|[+-][0-9]{2}:[0-9]{2})");

    private DeploymentEnvelopes() {
    }

    static JsonNode unwrap(JsonNode root, boolean structured) {
        if (structured || root.has("specversion")) {
            return cloudEvent(root);
        }
        return root.has("context") ? cdEvent(root, null) : root;
    }

    private static JsonNode cloudEvent(JsonNode cloud) {
        require("1.0".equals(required(cloud, "specversion", 3)));
        for (String field : cloud.propertyNames()) {
            var value = cloud.get(field);
            require(CLOUD_ATTRIBUTE.matcher(field).matches() && !WORKSPACE_FIELDS.contains(field)
                    && (field.equals("data") || value.isString() || value.isNull() || value.isBoolean()
                            || value.isIntegralNumber() && value.canConvertToInt()));
        }
        jsonContentType(cloud, "datacontenttype");
        String subject = cloud.hasNonNull("subject") ? text(cloud, "subject", 2048) : null;
        Context context = readContext(cloud, "time");
        require(cloud.get("data") instanceof ObjectNode);
        ObjectNode data = (ObjectNode) cloud.get("data");
        if (context.type().startsWith("dev.cdevents.")) {
            require(required(data.path("subject"), "id", 128).equals(subject));
            return cdEvent(data, context);
        }
        require(!data.has("eventId") && !data.has("source") && !data.has("time"));
        return context.populate(data);
    }

    private static JsonNode cdEvent(JsonNode body, Context cloud) {
        require(CD_FIELDS.containsAll(body.propertyNames()));
        var context = body.path("context");
        var subject = body.path("subject");
        var content = subject.path("content");
        var deployment = readContext(context, "timestamp");
        require(cloud == null || cloud.equals(deployment));
        for (var node : List.of(context, subject, content, content.path("environment"), body.path("customData"))) {
            require(node.propertyNames().stream().noneMatch(WORKSPACE_FIELDS::contains));
        }
        // The two event schema versions use different CDEvents context version attributes.
        require(switch (deployment.type()) {
            case DEPLOYED_02 -> !context.has("specversion")
                    && Set.of("0.4.0", "0.4.1").contains(required(context, "version", 8));
            case DEPLOYED_03 -> !context.has("version") && "0.5.0".equals(required(context, "specversion", 8));
            default -> false;
        });
        require(!subject.has("type") || "service".equals(required(subject, "type", 32)));
        String service = required(subject, "id", 128);
        String environment = required(content.path("environment"), "id", 128);
        String artifact = required(content, "artifactId", 512);
        jsonContentType(body, "customDataContentType");
        var event = deployment.populate(JsonNodeFactory.instance.objectNode())
                .put("serviceName", service).put("environment", environment)
                .put("status", "SUCCESS").put("artifact", artifact).put("version", artifact);
        // Keep the complete artifact identity when the producer reports no separate service version.
        if (body.hasNonNull("customData")) {
            JsonNode custom = body.get("customData");
            require(custom.isObject() && custom.propertyNames().stream().noneMatch(CD_IDENTITY::contains));
            for (var field : CUSTOM_FIELDS) {
                if (custom.hasNonNull(field)) {
                    event.set(field, custom.get(field));
                }
            }
        }
        return event;
    }

    private static Context readContext(JsonNode data, String timeField) {
        URI source = URI.create(text(data, "source", 256));
        String value = required(data, timeField, 40);
        require(TIMESTAMP.matcher(value).matches());
        return new Context(required(data, "id", 192), source.toString(), required(data, "type", 256),
                OffsetDateTime.parse(value).toInstant());
    }

    private record Context(String id, String source, String type, Instant time) {
        ObjectNode populate(ObjectNode data) {
            return data.put("eventId", id).put("source", source).put("time", time.toEpochMilli());
        }
    }

    private static void jsonContentType(JsonNode node, String field) {
        String type = optional(node, field, 128);
        if (type != null) {
            var media = MediaType.parseMediaType(type);
            require(MediaType.APPLICATION_JSON.includes(media)
                    || field.equals("datacontenttype") && media.isConcrete()
                    && media.getType().equals("application") && media.getSubtype().endsWith("+json"));
        }
    }
}
