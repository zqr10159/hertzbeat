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

package org.apache.hertzbeat.manager.service.entity;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway.ServiceKey;

/** Case-preserving resource identity. Catalog aliases follow the same precedence as entity RED. */
public record ServiceChangeIdentity(String serviceName, String serviceNamespace, String environment) {

    public static ServiceChangeIdentity registered(ObserveEntity entity, List<EntityIdentity> aliases) {
        var identity = EntityApmRedReadModelService.resolveIdentity(entity, aliases);
        return new ServiceChangeIdentity(identity.serviceName(), identity.serviceNamespace(),
                identity.deploymentEnvironment());
    }

    /** A monitor can narrow a binding with only a namespace or environment. Conflicting hints are unusable. */
    public static ServiceChangeIdentity hints(Monitor monitor) {
        var labels = Objects.requireNonNullElse(monitor.getLabels(), Map.<String, String>of());
        var notes = Objects.requireNonNullElse(monitor.getAnnotations(), Map.<String, String>of());
        for (String key : List.of("service.name", "service.namespace", "deployment.environment.name")) {
            if (labels.containsKey(key) && notes.containsKey(key) && !Objects.equals(labels.get(key), notes.get(key))) {
                return null;
            }
        }
        return new ServiceChangeIdentity(labels.getOrDefault("service.name", notes.get("service.name")),
                labels.getOrDefault("service.namespace", notes.get("service.namespace")),
                labels.getOrDefault("deployment.environment.name", notes.get("deployment.environment.name")));
    }

    public ServiceKey key() {
        return new ServiceKey(serviceNamespace, serviceName);
    }

    public boolean validHints() {
        return valid(serviceName) && valid(serviceNamespace) && valid(environment);
    }

    public boolean matches(ServiceChangeIdentity hint) {
        return (hint.serviceName == null || hint.serviceName.equals(serviceName))
                && (hint.serviceNamespace == null || hint.serviceNamespace.equals(serviceNamespace))
                && (hint.environment == null || hint.environment.equals(environment));
    }

    private static boolean valid(String value) {
        return value == null || !value.isBlank() && value.length() <= 128
                && value.chars().noneMatch(Character::isISOControl);
    }
}
