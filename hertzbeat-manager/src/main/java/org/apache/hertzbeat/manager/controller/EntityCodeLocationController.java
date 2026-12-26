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

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;
import static org.apache.hertzbeat.common.constants.CommonConstants.PARAM_INVALID_CODE;
import static org.springframework.http.MediaType.APPLICATION_JSON_VALUE;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.parameters.RequestBody;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.delivery.CodeLocationService;
import org.apache.hertzbeat.manager.service.delivery.CodeLocationSettings;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/** Administrator-managed source repositories and trusted pipeline URL bases for a catalog entity. */
@RestController
@RequiredArgsConstructor
@RequestMapping(path = "/api/entities/{entityId:\\d+}/code-locations", produces = APPLICATION_JSON_VALUE)
public class EntityCodeLocationController {
    private static final int MAX_BODY_BYTES = 64 * 1024;
    private static final Pattern REVISION_TAG = Pattern.compile("\"([a-f0-9]{64})\"");
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY, DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private final CodeLocationService service;

    @GetMapping
    @Operation(summary = "Read confirmed delivery settings and catalog suggestions")
    public Message<CodeLocationSettings> read(@PathVariable long entityId) {
        return Message.success(service.read(entityId));
    }

    @PutMapping(consumes = APPLICATION_JSON_VALUE)
    @Operation(summary = "Replace confirmed repositories and pipelines",
            requestBody = @RequestBody(required = true,
                    content = @Content(schema = @Schema(implementation = CodeLocationSettings.Confirmed.class))))
    public Message<CodeLocationSettings> replace(@PathVariable long entityId,
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            HttpServletRequest request) throws IOException {
        byte[] body = request.getInputStream().readNBytes(MAX_BODY_BYTES + 1);
        if (body.length > MAX_BODY_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE, "Delivery settings too large");
        }
        return Message.success(service.replace(entityId, JSON.readTree(body), expectedRevision(ifMatch)));
    }

    @DeleteMapping("/{locationId}")
    @Operation(summary = "Remove a confirmed repository without changing pipeline settings")
    public Message<CodeLocationSettings> delete(@PathVariable long entityId, @PathVariable String locationId,
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch) {
        return Message.success(service.delete(entityId, locationId, expectedRevision(ifMatch)));
    }

    private static String expectedRevision(String ifMatch) {
        if (ifMatch == null) {
            return null;
        }
        var match = REVISION_TAG.matcher(ifMatch);
        if (!match.matches()) {
            throw new IllegalArgumentException("Expected a single quoted delivery settings revision");
        }
        return match.group(1);
    }

    @ExceptionHandler({IllegalArgumentException.class, JacksonException.class})
    ResponseEntity<Message<Void>> invalidSettings() {
        return ResponseEntity.badRequest().body(Message.fail(PARAM_INVALID_CODE, "Invalid delivery settings"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> failure(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(Message.fail(FAIL_CODE, exception.getReason()));
    }
}
