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

import java.io.IOException;
import java.io.InputStream;
import java.time.DateTimeException;
import java.time.Instant;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Bounded, strict decoding shared by all deployment producers. No raw payload is retained. */
public final class DeploymentEventReader {
    private static final int MAX_BYTES = 64 * 1024;
    private static final long MAX_TIME = Instant.parse("9999-12-31T23:59:59.999Z").toEpochMilli();
    private static final JsonMapper JSON = JsonMapper.builder(JsonFactory.builder()
                    .streamReadConstraints(StreamReadConstraints.builder().maxNestingDepth(24).build()).build())
            .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private static final Set<String> FIELDS = Set.of("eventId", "source", "time", "serviceName",
            "serviceNamespace", "environment", "version", "status", "rollback", "repositoryUrl",
            "commitSha", "pullRequest", "pipelineId", "runUrl", "jobUrl", "deploymentUrl", "artifact");
    private static final Set<String> STATUSES = Set.of("SUCCESS", "FAILED", "STARTED", "CANCELLED");
    private static final Pattern COMMIT = Pattern.compile("[a-fA-F0-9]{7,40}|[a-fA-F0-9]{64}");
    private static final Pattern PULL_REQUEST = Pattern.compile("[1-9][0-9]{0,19}");
    private static final Pattern PIPELINE = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}");

    private DeploymentEventReader() {
    }

    public static DeploymentEvent read(InputStream body, boolean structured) throws IOException {
        byte[] bytes = body.readNBytes(MAX_BYTES + 1);
        if (bytes.length > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE, "Deployment event exceeds 64 KiB");
        }
        try {
            var root = JSON.readTree(bytes);
            require(root != null && root.isObject());
            return event(DeploymentEnvelopes.unwrap(root, structured));
        } catch (JacksonException | IllegalArgumentException | DateTimeException | ArithmeticException invalid) {
            // Parse errors can include credentials or raw input. Do not log or return exception details.
            throw invalidEvent();
        }
    }

    private static DeploymentEvent event(JsonNode data) {
        require(FIELDS.containsAll(data.propertyNames()));
        var timestamp = data.path("time");
        require(timestamp.isIntegralNumber() && timestamp.canConvertToLong()
                && timestamp.longValue() > 0 && timestamp.longValue() <= MAX_TIME);
        String status = required(data, "status", 16);
        require(STATUSES.contains(status));
        var rollback = data.path("rollback");
        require(!data.hasNonNull("rollback") || rollback.isBoolean());
        String commit = optional(data, "commitSha", 64);
        String pullRequest = optional(data, "pullRequest", 20);
        String pipeline = optional(data, "pipelineId", 128);
        require(commit == null || COMMIT.matcher(commit).matches());
        require(pullRequest == null || PULL_REQUEST.matcher(pullRequest).matches());
        require(pipeline == null || PIPELINE.matcher(pipeline).matches()
                && !pipeline.contains("..") && !pipeline.contains("//"));
        return new DeploymentEvent(required(data, "eventId", 192), source(text(data, "source", 256)),
                timestamp.longValue(), required(data, "serviceName", 128), optional(data, "serviceNamespace", 128),
                optional(data, "environment", 128), required(data, "version", 512), status, rollback.asBoolean(false),
                link(data, "repositoryUrl"), commit, pullRequest, pipeline, link(data, "runUrl"),
                link(data, "jobUrl"), link(data, "deploymentUrl"), optional(data, "artifact", 512));
    }

    private static String source(String value) {
        if (value.regionMatches(true, 0, "https:", 0, 6)) {
            // A source identifies a producer. A trailing slash can distinguish two different producers.
            String canonical = CodeLocationLinks.pipeline(value);
            return value.endsWith("/") ? canonical + "/" : canonical;
        }
        require((!value.contains(":") || value.regionMatches(true, 0, "urn:", 0, 4))
                && !value.contains("//") && !value.contains("?") && !value.contains("#")
                && !value.contains("\\") && !value.contains("@"));
        return value;
    }

    private static String link(JsonNode data, String field) {
        if (!data.hasNonNull(field)) {
            return null;
        }
        String value = text(data, field, 2048);
        return field.equals("repositoryUrl")
                ? CodeLocationLinks.repository(value, null) : CodeLocationLinks.pipeline(value);
    }

    static String optional(JsonNode data, String field, int limit) {
        return data.hasNonNull(field) ? required(data, field, limit) : null;
    }

    static String required(JsonNode data, String field, int limit) {
        String text = text(data, field, limit);
        require(!text.contains("://") && !text.startsWith("//"));
        return text;
    }

    static String text(JsonNode data, String field, int limit) {
        JsonNode node = data.path(field);
        require(node.isString());
        String text = node.stringValue();
        require(!text.isBlank() && text.length() <= limit && text.equals(text.strip())
                && text.codePoints().noneMatch(c -> Character.isISOControl(c)
                        || Character.getType(c) == Character.SURROGATE || Character.getType(c) == Character.FORMAT));
        return text;
    }

    static void require(boolean valid) {
        if (!valid) {
            throw invalidEvent();
        }
    }

    private static ResponseStatusException invalidEvent() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid deployment event");
    }
}
