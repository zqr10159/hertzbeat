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

import static org.apache.hertzbeat.manager.service.delivery.ServiceChangeResolver.LIMIT;

import java.util.List;
import java.util.function.Function;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.service.entity.ServiceChangeIdentity;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.TraceBuild;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext.Deployment;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Combines deployment history with independent, optional observations from the same workspace and window. */
@Service
@RequiredArgsConstructor
public class ServiceChangesService {
    private final ServiceChangeResolver resolver;
    private final DeploymentHistory history;
    private final ObjectProvider<GreptimeServiceChanges> telemetry;

    /** The workspace is never a request parameter. Omitted dimensions on an exact read must remain absent. */
    public record Request(long start, long end, String serviceName, String serviceNamespace, String environment,
                          Long entityId, Long monitorId, boolean resolve) {
        ServiceChangeIdentity hints() {
            return new ServiceChangeIdentity(serviceName, serviceNamespace, environment);
        }

        Scope scope(String workspace, ServiceChangeIdentity identity) {
            return new Scope(workspace, start, end, null, identity.environment(),
                    identity.serviceName(), identity.serviceNamespace());
        }

        void validate() {
            boolean invalidMonitor = monitorId != null && (monitorId <= 0 || entityId != null
                    || serviceName != null || serviceNamespace != null || environment != null);
            boolean missingSelector = monitorId == null && entityId == null && serviceName == null;
            if (start < 0 || end <= start || end - start > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS
                    || !hints().validHints() || entityId != null && entityId <= 0
                    || invalidMonitor || missingSelector) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid service changes scope");
            }
        }
    }

    /** Only occupied server-span buckets, with epoch millisecond starts. */
    public record Trend(long time, long requests, long errors, Double latencyP95Ms) {
    }

    /** An active monitor bound to this registered service. */
    public record MonitorLink(String id, String name) {
    }

    /** Native events, the preceding success and observed releases remain distinct evidence. */
    public record Result(String workspaceId, long start, long end, String state, String entityId,
                         ServiceChangeIdentity identity, List<ServiceChangeIdentity> candidates,
                         List<DeploymentEvent> events, DeploymentEvent previous, List<ObservedRelease> versions,
                         String telemetry, List<Deployment> deployments, boolean truncated, List<Trend> trend,
                         List<MonitorLink> monitors, List<ServiceRequestGroup> requestGroups) {
    }

    public Result read(Request request) {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Authenticated workspace required");
        }
        request.validate();
        var evidence = new Evidence(telemetry);
        var selection = resolver.resolve(workspace, request, evidence);
        var identity = selection.identity();
        if (identity == null) {
            return new Result(workspace, request.start(), request.end(), selection.state(), null, null,
                    selection.candidates(), List.of(), null, List.of(), evidence.status(), List.of(),
                    selection.truncated(), List.of(), List.of(), List.of());
        }
        var scope = request.scope(workspace, identity);
        var events = history.between(workspace, identity.serviceName(), identity.serviceNamespace(),
                identity.environment(), scope.start(), scope.end());
        var previous = history.preceding(workspace, identity.serviceName(), identity.serviceNamespace(),
                identity.environment(), scope.start()).orElse(null);
        var links = resolver.links(workspace, selection.entityId(), identity);
        var traces = evidence.fetch(source -> source.traceBuilds(scope));
        var traceVersions = traces.stream().map(TraceBuild::build).filter(build -> build.version() != null).toList();
        // The warehouse bounds unversioned traffic separately. Its overflow cannot be detected from versions.
        evidence.truncated |= traces.size() - traceVersions.size() > LIMIT;
        var requestGroups = evidence.bounded(ServiceRequestGroup.summarize(traces));
        var versions = evidence.bounded(ObservedRelease.summarize(
                evidence.bounded(traceVersions),
                evidence.read(source -> source.logBuilds(scope)),
                evidence.read(source -> source.metricBuilds(scope))));
        var deployments = evidence.read(source -> source.deployments(scope));
        var trend = evidence.read(source -> source.trend(scope).stream()
                .map(bucket -> new Trend(bucket.start(), bucket.requests(), bucket.errors(), bucket.latencyP95Ms()))
                .toList());
        String entityId = selection.entityId() == null ? null : selection.entityId().toString();
        return new Result(workspace, scope.start(), scope.end(), selection.state(), entityId, identity,
                List.of(), events.stream().limit(LIMIT).toList(), previous, versions, evidence.status(), deployments,
                events.size() > LIMIT || evidence.truncated || links.truncated(), trend, links.monitors(), requestGroups);
    }

    /** Per-request telemetry availability. A failed trace read must not discard logs or native history. */
    static final class Evidence {
        private GreptimeServiceChanges source;
        private boolean queried;
        private boolean failed;
        private boolean truncated;

        Evidence(ObjectProvider<GreptimeServiceChanges> provider) {
            try {
                source = provider.getIfAvailable();
            } catch (RuntimeException unavailable) {
                failed = true;
            }
        }

        <T> List<T> read(Function<GreptimeServiceChanges, List<T>> query) {
            return bounded(fetch(query));
        }

        private <T> List<T> fetch(Function<GreptimeServiceChanges, List<T>> query) {
            if (source == null) {
                return List.of();
            }
            try {
                queried = true;
                return List.copyOf(query.apply(source));
            } catch (RuntimeException unavailable) {
                failed = true;
                return List.of();
            }
        }

        <T> List<T> bounded(List<T> rows) {
            truncated |= rows.size() > LIMIT;
            return rows.stream().limit(LIMIT).toList();
        }

        String status() {
            return queried && !failed ? "ready" : "unavailable";
        }

        boolean failed() {
            return failed;
        }

        boolean truncated() {
            return truncated;
        }
    }
}
