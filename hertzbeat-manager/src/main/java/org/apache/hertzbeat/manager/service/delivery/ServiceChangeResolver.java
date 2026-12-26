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

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.manager.EntityMonitorBind;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway.RegisteredService;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway.ServiceKey;
import org.apache.hertzbeat.manager.dao.ServiceChangeCatalogDao;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService.Evidence;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService.MonitorLink;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService.Request;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityMonitorBindQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityMonitorQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceQueryService;
import org.apache.hertzbeat.manager.service.entity.ServiceChangeIdentity;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

/** Resolves only explicit monitor ownership and exact catalog identities, including operator assignments. */
@Service
@RequiredArgsConstructor
public class ServiceChangeResolver {
    static final int LIMIT = 100;
    private static final PageRequest PAGE = PageRequest.of(0, LIMIT + 1);
    // Bound remote query fan-out when an entity has many manually assigned logical services.
    private static final int MAX_DISCOVERY_SCOPES = 8;
    private final EntityWorkspaceQueryService entities;
    private final EntityIdentityQueryService aliases;
    private final ServiceChangeCatalogDao catalog;
    private final EntityMonitorQueryService monitors;
    private final EntityMonitorBindQueryService binds;
    private final DeploymentHistory history;

    record Resolution(String state, Long entityId, ServiceChangeIdentity identity,
                      List<ServiceChangeIdentity> candidates, boolean truncated) {
        static Resolution unresolved(String state) {
            return new Resolution(state, null, null, List.of(), false);
        }
    }

    record Links(List<MonitorLink> monitors, boolean truncated) {
    }

    Resolution resolve(String workspace, Request request, Evidence telemetry) {
        var hint = request.hints();
        Long entityId = request.entityId();
        if (request.monitorId() != null) {
            var monitor = monitors.findMonitor(request.monitorId())
                    .filter(m -> request.monitorId().equals(m.getId()) && workspace.equals(m.getWorkspaceId()));
            if (monitor.isEmpty()) {
                return Resolution.unresolved("unbound");
            }
            var owners = binds.findMonitorBindsByMonitorId(request.monitorId()).stream()
                    .filter(b -> request.monitorId().equals(b.getMonitorId()) && "active".equals(b.getStatus()))
                    .map(EntityMonitorBind::getEntityId).distinct().toList();
            if (owners.isEmpty()) {
                return Resolution.unresolved("unbound");
            }
            hint = ServiceChangeIdentity.hints(monitor.get());
            if (owners.size() != 1 || hint == null || !hint.validHints()) {
                return Resolution.unresolved("ambiguous");
            }
            entityId = owners.getFirst();
            if (entityId == null || entityId <= 0) {
                return Resolution.unresolved("unbound");
            }
        }

        var candidates = new Candidates();
        if (entityId != null) {
            return registered(workspace, entityId, hint, request, telemetry, candidates);
        }
        if (request.resolve() && (hint.serviceNamespace() == null || hint.environment() == null)) {
            discover(workspace, request, hint, hint.serviceNamespace() == null, telemetry, candidates);
            if (!candidates.unique()) {
                return candidates.unresolved();
            }
            hint = candidates.identities.getFirst();
        }
        // Exact service reads remain useful even without a catalog record. Never attach a guessed owner.
        var registrations = entities.findRegisteredServices(workspace, Set.of(hint.key()));
        var group = owners(workspace, registrations.getOrDefault(hint.key(), List.of()));
        var matches = forDeployment(group, hint.environment());
        Long owner = matches.size() == 1 ? matches.getFirst().entity().getId() : null;
        return new Resolution("ready", owner, hint, List.of(), false);
    }

    private Resolution registered(String workspace, long id, ServiceChangeIdentity hint, Request request,
                                  Evidence telemetry, Candidates candidates) {
        var entity = entities.findEntityById(workspace, id).filter(e -> Objects.equals(e.getId(), id)
                && workspace.equals(e.getWorkspaceId()) && "service".equals(e.getType()));
        if (entity.isEmpty()) {
            return Resolution.unresolved("unbound");
        }
        var keys = new LinkedHashSet<ServiceKey>();
        if (hint.serviceName() != null && hint.serviceNamespace() != null) {
            keys.add(hint.key());
        } else {
            var primary = ServiceChangeIdentity.registered(entity.get(), aliases.findIdentities(workspace, id));
            if (primary.validHints() && primary.serviceName() != null) {
                keys.add(primary.key());
            }
            var assigned = catalog.assignments(workspace, id, PAGE);
            candidates.truncated = assigned.size() > LIMIT;
            assigned.stream().limit(LIMIT).filter(a -> workspace.equals(a.getWorkspaceId())
                            && Objects.equals(a.getEntityId(), id) && "assigned".equals(a.getAssignmentMode()))
                    .map(a -> new ServiceKey(a.getServiceNamespace(), a.getServiceName())).forEach(keys::add);
            keys.removeIf(key -> hint.serviceName() != null && !hint.serviceName().equals(key.name())
                    || hint.serviceNamespace() != null && !hint.serviceNamespace().equals(key.namespace()));
        }
        // Recheck the forward mapping. Detachments, deleted targets and a reassignment override the alias.
        var registrations = entities.findRegisteredServices(workspace, keys);
        for (var key : keys) {
            var group = owners(workspace, registrations.getOrDefault(key, List.of()));
            var target = group.stream().filter(owner -> Objects.equals(owner.entity().getId(), id)).findFirst();
            if (target.isEmpty()) {
                continue;
            }
            String environment = hint.environment() != null ? hint.environment() : target.get().environment();
            var compatible = environment == null ? group : forDeployment(group, environment);
            if (!compatible.contains(target.get())) {
                continue;
            }
            if (compatible.size() != 1) {
                return Resolution.unresolved("ambiguous");
            }
            var identity = new ServiceChangeIdentity(key.name(), key.namespace(), environment);
            if (identity.serviceName() == null || !identity.validHints()) {
                return Resolution.unresolved("unbound");
            }
            if (environment != null) {
                candidates.identities.add(identity);
            } else if (candidates.lookups < MAX_DISCOVERY_SCOPES) {
                discover(workspace, request, identity, false, telemetry, candidates);
            } else {
                candidates.truncated = true;
            }
        }
        return candidates.unique()
                ? new Resolution("ready", id, candidates.identities.getFirst(), List.of(), false)
                : candidates.unresolved();
    }

    private List<RegisteredService> owners(String workspace, List<RegisteredService> group) {
        return group.stream().filter(owner -> workspace.equals(owner.entity().getWorkspaceId())
                && "service".equals(owner.entity().getType()) && owner.entity().getId() != null
                && owner.entity().getId() > 0).toList();
    }

    private List<RegisteredService> forDeployment(List<RegisteredService> owners, String environment) {
        return owners.stream().filter(owner -> owner.environment() == null
                || owner.environment().equals(environment)).toList();
    }

    private void discover(String workspace, Request request, ServiceChangeIdentity hint, boolean anyNamespace,
                          Evidence telemetry, Candidates candidates) {
        candidates.lookups++;
        var events = history.candidates(workspace, hint.serviceName(), request.end());
        // The native limit precedes hint filtering. Even a single survivor cannot prove uniqueness on overflow.
        candidates.truncated |= events.size() > LIMIT;
        events.stream().limit(LIMIT).map(e -> new ServiceChangeIdentity(e.serviceName(),
                        e.serviceNamespace(), e.environment()))
                .filter(value -> value.matches(hint) && (anyNamespace
                        || Objects.equals(value.serviceNamespace(), hint.serviceNamespace())))
                .forEach(candidates.identities::add);
        var rows = telemetry.read(source -> source.candidates(request.scope(workspace, hint), anyNamespace));
        candidates.truncated |= telemetry.truncated();
        candidates.incomplete |= telemetry.failed();
        for (var row : rows) {
            var identity = new ServiceChangeIdentity(hint.serviceName(), row.serviceNamespace(), row.environment());
            if (!identity.validHints() || !identity.matches(hint) || !anyNamespace
                    && !Objects.equals(identity.serviceNamespace(), hint.serviceNamespace())) {
                candidates.incomplete = true;
            } else {
                candidates.identities.add(identity);
            }
        }
    }

    Links links(String workspace, Long owner, ServiceChangeIdentity identity) {
        if (owner == null) {
            return new Links(List.of(), false);
        }
        var rows = catalog.monitors(workspace, owner, PAGE);
        var links = rows.stream().limit(LIMIT).filter(m -> workspace.equals(m.getWorkspaceId())
                        && m.getId() != null && m.getId() > 0 && m.getName() != null && !m.getName().isBlank())
                .filter(m -> {
                    var hints = ServiceChangeIdentity.hints(m);
                    return hints != null && identity.matches(hints);
                })
                .map(m -> new MonitorLink(m.getId().toString(), m.getName())).toList();
        return new Links(links, rows.size() > LIMIT);
    }

    private static final class Candidates {
        private final LinkedHashSet<ServiceChangeIdentity> identities = new LinkedHashSet<>();
        private int lookups;
        private boolean truncated;
        private boolean incomplete;

        boolean unique() {
            return identities.size() == 1 && !truncated && !incomplete;
        }

        Resolution unresolved() {
            String state = identities.isEmpty() && !truncated ? "unbound" : "ambiguous";
            return new Resolution(state, null, null, identities.stream().limit(LIMIT).toList(),
                    truncated || identities.size() > LIMIT);
        }
    }
}
