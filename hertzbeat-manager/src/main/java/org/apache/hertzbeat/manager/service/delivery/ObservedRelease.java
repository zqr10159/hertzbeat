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

import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Build;

/** Service versions reported by telemetry, independent of the deployment history. */
public record ObservedRelease(String version, long firstSeen, long lastSeen, List<String> signals,
                              List<Revision> revisions) {

    private static final Pattern FULL_REVISION = Pattern.compile("(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})");

    /** Repository and commit must come from the same resource. This is not a trusted link. */
    public record Revision(String repositoryUrl, String commitSha, List<String> signals) {
    }

    private record Source(String repository, String commit) {
    }

    static List<ObservedRelease> summarize(List<Build> traces, List<Build> logs, List<Build> metrics) {
        Map<String, Observations> releases = new LinkedHashMap<>();
        collect(releases, "traces", traces);
        collect(releases, "logs", logs);
        collect(releases, "metrics", metrics);
        return releases.entrySet().stream()
                .map(entry -> entry.getValue().release(entry.getKey()))
                .sorted(Comparator.comparingLong(ObservedRelease::lastSeen).reversed().thenComparing(ObservedRelease::version))
                .toList();
    }

    private static void collect(Map<String, Observations> releases, String signal, List<Build> rows) {
        for (Build row : rows) {
            String version = row.version();
            if (version != null && !version.isBlank() && version.length() <= 512) {
                releases.computeIfAbsent(version, ignored -> new Observations()).add(signal, row);
            }
        }
    }

    private static final class Observations {
        private final Set<String> signals = new LinkedHashSet<>();
        private final Map<Source, Set<String>> revisions = new LinkedHashMap<>();
        private long first = Long.MAX_VALUE;
        private long last;

        void add(String signal, Build row) {
            first = Math.min(first, row.firstSeen());
            last = Math.max(last, row.lastSeen());
            signals.add(signal);
            if (row.repositoryUrl() == null || row.commitSha() == null || !FULL_REVISION.matcher(row.commitSha()).matches()) {
                return;
            }
            String repository;
            try {
                repository = CodeLocationLinks.repository(row.repositoryUrl(), null);
            } catch (IllegalArgumentException invalid) {
                // Never return credentials or an unvalidated URL from a resource attribute.
                return;
            }
            var source = new Source(repository, row.commitSha().toLowerCase(Locale.ROOT));
            revisions.computeIfAbsent(source, ignored -> new LinkedHashSet<>()).add(signal);
        }

        ObservedRelease release(String version) {
            var sources = revisions.entrySet().stream().map(entry -> new Revision(entry.getKey().repository(),
                    entry.getKey().commit(), List.copyOf(entry.getValue()))).toList();
            return new ObservedRelease(version, first, last, List.copyOf(signals), sources);
        }
    }
}
