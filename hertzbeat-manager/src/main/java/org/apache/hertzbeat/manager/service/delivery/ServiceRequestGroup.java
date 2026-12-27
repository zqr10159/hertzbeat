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

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.manager.service.delivery.ObservedRelease.Source;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Failure;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.TraceBuild;

/** Server requests attributed only to the version and source on their own resource. */
@JsonInclude(JsonInclude.Include.ALWAYS)
public record ServiceRequestGroup(String version, String repositoryUrl, String commitSha,
                                  long requests, long errors, Sample sample) {
    private static final Comparator<Failure> LATEST = Comparator.comparingLong(Failure::timeNanos).reversed()
            .thenComparing(Failure::traceId).thenComparing(Failure::spanId);

    /** A failed server span from this group, with its original start in epoch milliseconds. */
    public record Sample(String traceId, String spanId, long sampleTime) {
    }

    private record Identity(String version, Source source) {
    }

    static List<ServiceRequestGroup> summarize(List<TraceBuild> traces) {
        Map<Identity, List<TraceBuild>> groups = new LinkedHashMap<>();
        for (var row : traces) {
            if (row.requests() > 0) {
                var key = new Identity(ObservedRelease.versionOf(row.build()), Source.from(row.build()));
                groups.computeIfAbsent(key, ignored -> new ArrayList<>()).add(row);
            }
        }
        return groups.entrySet().stream().map(entry -> group(entry.getKey(), entry.getValue()))
                .sorted(Comparator.comparingLong(ServiceRequestGroup::requests).reversed()).toList();
    }

    private static ServiceRequestGroup group(Identity key, List<TraceBuild> rows) {
        var source = key.source();
        long requests = rows.stream().mapToLong(TraceBuild::requests).sum();
        long errors = rows.stream().mapToLong(TraceBuild::errors).sum();
        Sample sample = rows.stream().map(TraceBuild::sample).filter(Objects::nonNull).min(LATEST)
                .map(row -> new Sample(row.traceId(), row.spanId(), TimeUnit.NANOSECONDS.toMillis(row.timeNanos())))
                .orElse(null);
        return new ServiceRequestGroup(key.version(), source == null ? null : source.repository(),
                source == null ? null : source.commit(), requests, errors, sample);
    }
}
