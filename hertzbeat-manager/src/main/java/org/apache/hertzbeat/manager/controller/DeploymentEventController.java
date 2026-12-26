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
import static org.springframework.http.MediaType.APPLICATION_JSON_VALUE;

import com.usthe.sureness.util.SurenessContextHolder;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.parameters.RequestBody;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.Collections;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.service.delivery.DeploymentEvent;
import org.apache.hertzbeat.manager.service.delivery.DeploymentEventReader;
import org.apache.hertzbeat.manager.service.delivery.DeploymentHistory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Private webhook for immutable service deployment evidence in the authenticated workspace. */
@RestController
@RequiredArgsConstructor
public class DeploymentEventController {
    private static final String CLOUD_EVENTS_JSON = "application/cloudevents+json";
    private static final MediaType STRUCTURED = MediaType.parseMediaType(CLOUD_EVENTS_JSON);
    private final DeploymentHistory history;

    @PostMapping(path = "/api/delivery/events", consumes = {APPLICATION_JSON_VALUE, CLOUD_EVENTS_JSON},
            produces = APPLICATION_JSON_VALUE)
    @Operation(summary = "Record a deployment event",
            description = "Send one native deployment, structured CloudEvent or CDEvents service.deployed event. "
                    + "The body limit is 64 KiB. Reusing a source and event ID requires identical deployment data.",
            requestBody = @RequestBody(required = true, content = {
                @Content(mediaType = APPLICATION_JSON_VALUE, schema = @Schema(implementation = DeploymentEvent.class,
                        requiredProperties = {"eventId", "source", "time", "serviceName", "version", "status"})),
                @Content(mediaType = CLOUD_EVENTS_JSON, schema = @Schema(type = "object"))
            }))
    public Message<DeploymentHistory.Receipt> receive(HttpServletRequest request) throws IOException {
        var subject = SurenessContextHolder.getBindSubject();
        if (subject == null || subject.getPrincipal() == null
                || AuthTokenRequestContext.currentAuthenticatedWorkspaceId() == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authenticated workspace required");
        }
        if (!subject.hasRole("admin")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Administrator access required");
        }
        // There is a single source of event identity. Never reinterpret binary CloudEvents as native JSON.
        if (!request.getParameterMap().isEmpty() || Collections.list(request.getHeaderNames()).stream()
                .anyMatch(name -> name.regionMatches(true, 0, "ce-", 0, 3))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Send event attributes in the JSON body only");
        }
        boolean structured = STRUCTURED.includes(MediaType.parseMediaType(request.getContentType()));
        return Message.success(history.record(DeploymentEventReader.read(request.getInputStream(), structured)));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> rejected(ResponseStatusException failure) {
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, failure.getReason()));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<Message<Void>> unavailable() {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(Message.fail(FAIL_CODE, "Deployment history unavailable"));
    }
}
