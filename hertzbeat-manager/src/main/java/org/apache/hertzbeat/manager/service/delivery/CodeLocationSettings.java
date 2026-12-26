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

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.apache.commons.codec.digest.DigestUtils;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** Entity-owned confirmations and untrusted catalog evidence, kept separate even on export and re-import. */
public record CodeLocationSettings(List<Location> locations, List<Pipeline> pipelines,
                                   List<Suggestion> suggestions, List<String> fingerprints, String revision) {

    private static final String CONFIRMED = "confirmedDelivery";
    private static final int MAX_ENTRIES = 32;
    // The smallest supported column for the entire HertzBeat document is MySQL TEXT.
    private static final int MAX_METADATA_BYTES = 65535;
    private static final Pattern LOCATION_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,63}");
    private static final Pattern PIPELINE_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** A confirmed Git repository and optional repository-relative path patterns. */
    public record Location(String id, String provider, String repositoryUrl, List<String> paths) {
    }

    /** An exact pipeline ID and the trusted URL base for its runs. */
    public record Pipeline(String id, String url) {
    }

    /** Evidence from catalog metadata, never a trusted link base. */
    public record Suggestion(String repositoryUrl, List<String> paths) {
    }

    /** Only the dedicated settings endpoint can change this part of the document. */
    public record Confirmed(List<Location> locations, List<Pipeline> pipelines) {
        String revision(String workspace, long entityId) {
            // Hash the normalized records so changes to catalog evidence or JSON key order do not stale a draft.
            return DigestUtils.sha256Hex(JSON.writeValueAsBytes(List.of(workspace, entityId, this)));
        }
    }

    static CodeLocationSettings read(String workspace, long entityId, JsonNode metadata) {
        var confirmed = confirmed(metadata);
        return new CodeLocationSettings(confirmed.locations(), confirmed.pipelines(),
                suggestions(metadata), fingerprints(metadata), confirmed.revision(workspace, entityId));
    }

    static JsonNode replace(JsonNode metadata, JsonNode input) {
        var current = confirmed(metadata);
        Map<String, String> existingIds = new HashMap<>();
        current.locations().forEach(location -> existingIds.put(key(location.repositoryUrl()), location.id()));
        return write(metadata, parse(input, existingIds));
    }

    static JsonNode delete(JsonNode metadata, String locationId) {
        var current = confirmed(metadata);
        var retained = current.locations().stream().filter(location -> !location.id().equals(locationId)).toList();
        if (retained.size() == current.locations().size()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Code location not found");
        }
        return write(metadata, new Confirmed(retained, current.pipelines()));
    }

    /**
     * A generic entity or definition write can echo its own settings or omit them. An imported document
     * must never grant trust to a different repository, pipeline, or entity, or replay a revoked link.
     */
    public static JsonNode forEntityWrite(JsonNode stored, JsonNode submitted) {
        JsonNode current = stored == null ? null : stored.get(CONFIRMED);
        if (submitted != null && submitted.hasNonNull(CONFIRMED) && !submitted.get(CONFIRMED).equals(current)) {
            throw new IllegalArgumentException("Use the code locations endpoint to confirm delivery settings");
        }
        if (current == null || current.isNull()) {
            return submitted;
        }
        if (submitted == null || submitted.isNull()) {
            return stored.deepCopy();
        }
        ObjectNode copy = copyMetadata(submitted);
        copy.set(CONFIRMED, current.deepCopy());
        return checked(copy);
    }

    static Confirmed confirmed(JsonNode metadata) {
        if (metadata == null || !metadata.hasNonNull(CONFIRMED)) {
            return new Confirmed(List.of(), List.of());
        }
        return parse(metadata.get(CONFIRMED), null);
    }

    private static Confirmed parse(JsonNode input, Map<String, String> existingIds) {
        require(input != null && input.isObject() && input.propertyNames().equals(Set.of("locations", "pipelines")));
        var locations = new ArrayList<Location>();
        var ids = new HashSet<String>();
        var repositories = new HashSet<String>();
        for (var item : array(input.get("locations"))) {
            require(item.isObject()
                    && Set.of("id", "provider", "repositoryUrl", "paths").containsAll(item.propertyNames()));
            String provider = text(item.path("provider"));
            require("github".equals(provider) || "gitlab".equals(provider));
            String repository = CodeLocationLinks.repository(text(item.path("repositoryUrl")), provider);
            String key = key(repository);
            require(repositories.add(key));
            String id;
            if (item.hasNonNull("id")) {
                id = text(item.get("id"));
                require(LOCATION_ID.matcher(id).matches());
            } else {
                // Repeated PUTs of a new location are idempotent. Persisted rows must already have an ID.
                require(existingIds != null);
                id = existingIds.get(key);
                if (id == null) {
                    id = UUID.randomUUID().toString();
                }
            }
            require(ids.add(id));
            locations.add(new Location(id, provider, repository, paths(item.path("paths"))));
        }
        var pipelines = new ArrayList<Pipeline>();
        var pipelineIds = new HashSet<String>();
        for (var item : array(input.get("pipelines"))) {
            require(item.isObject() && item.propertyNames().equals(Set.of("id", "url")));
            String id = text(item.get("id"));
            require(validPipelineId(id) && pipelineIds.add(id));
            pipelines.add(new Pipeline(id, CodeLocationLinks.pipeline(text(item.get("url")))));
        }
        return new Confirmed(List.copyOf(locations), List.copyOf(pipelines));
    }

    private static JsonNode write(JsonNode metadata, Confirmed confirmed) {
        ObjectNode copy = copyMetadata(metadata);
        if (confirmed.locations().isEmpty() && confirmed.pipelines().isEmpty()) {
            if (!copy.has(CONFIRMED)) {
                return metadata;
            }
            copy.remove(CONFIRMED);
            if (copy.isEmpty()) {
                return null;
            }
        } else {
            copy.set(CONFIRMED, JSON.valueToTree(confirmed));
        }
        return checked(copy);
    }

    private static ObjectNode copyMetadata(JsonNode metadata) {
        if (metadata == null || metadata.isNull()) {
            return JSON.createObjectNode();
        }
        require(metadata.isObject());
        return ((ObjectNode) metadata).deepCopy();
    }

    private static JsonNode checked(ObjectNode metadata) {
        require(metadata.toString().getBytes(StandardCharsets.UTF_8).length <= MAX_METADATA_BYTES);
        return metadata;
    }

    private static List<Suggestion> suggestions(JsonNode metadata) {
        if (metadata == null || !metadata.path("codeLocations").isArray()) {
            return List.of();
        }
        var suggestions = new LinkedHashSet<Suggestion>();
        for (var item : metadata.get("codeLocations")) {
            if (suggestions.size() == MAX_ENTRIES) {
                break;
            }
            try {
                var raw = item.hasNonNull("repositoryURL") ? item.get("repositoryURL") : item.path("repositoryUrl");
                String url = CodeLocationLinks.repository(text(raw), null);
                suggestions.add(new Suggestion(url, item.hasNonNull("paths") ? paths(item.get("paths")) : List.of()));
            } catch (IllegalArgumentException ignored) {
                // Unsafe or incomplete evidence must neither become a suggested link nor block unrelated edits.
            }
        }
        return List.copyOf(suggestions);
    }

    private static List<String> fingerprints(JsonNode metadata) {
        JsonNode values = metadata == null ? null : metadata.path("pipelines").path("fingerprints");
        if (values == null || !values.isArray()) {
            return List.of();
        }
        return values.valueStream().filter(JsonNode::isString).map(JsonNode::stringValue)
                .filter(CodeLocationSettings::validPipelineId).distinct().limit(MAX_ENTRIES).toList();
    }

    private static boolean validPipelineId(String id) {
        return PIPELINE_ID.matcher(id).matches() && !id.contains("//") && !id.contains("..");
    }

    private static List<String> paths(JsonNode values) {
        return array(values).valueStream().map(CodeLocationSettings::text)
                .map(CodeLocationLinks::relativePath).distinct().toList();
    }

    private static JsonNode array(JsonNode value) {
        require(value != null && value.isArray() && value.size() <= MAX_ENTRIES);
        return value;
    }

    private static String text(JsonNode value) {
        require(value.isString() && !value.stringValue().isBlank());
        return value.stringValue();
    }

    private static String key(String url) {
        return url.toLowerCase(Locale.ROOT);
    }

    private static void require(boolean valid) {
        if (!valid) {
            throw new IllegalArgumentException("Invalid repository or pipeline settings");
        }
    }
}
