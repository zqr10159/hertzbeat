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

import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService.Request;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService.Result;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.server.ResponseStatusException;

/** Read the timeline for one observed service, registered service or bound monitor. */
@RestController
@RequiredArgsConstructor
public class ServiceChangesController {
    private final ServiceChangesService changes;

    @GetMapping("/api/entities/services/observations/context/changes")
    public Message<Result> read(@RequestParam long start, @RequestParam long end,
                                @RequestParam(required = false) String serviceName,
                                @RequestParam(required = false) String serviceNamespace,
                                @RequestParam(required = false) String environment,
                                @RequestParam(required = false) Long entityId,
                                @RequestParam(required = false) Long monitorId,
                                @RequestParam(defaultValue = "false") boolean resolve) {
        return Message.success(changes.read(new Request(start, end, serviceName, serviceNamespace,
                environment, entityId, monitorId, resolve)));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> status(ResponseStatusException failure) {
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, failure.getReason()));
    }

    @ExceptionHandler({MissingServletRequestParameterException.class, MethodArgumentTypeMismatchException.class})
    ResponseEntity<Message<Void>> invalidParameter() {
        return ResponseEntity.badRequest().body(Message.fail(FAIL_CODE, "Invalid service changes scope"));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<Message<Void>> unavailable() {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(Message.fail(FAIL_CODE, "Service changes unavailable"));
    }
}
