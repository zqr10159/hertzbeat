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

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import jakarta.persistence.Tuple;
import java.time.LocalDateTime;
import java.util.Objects;
import java.util.function.UnaryOperator;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.springframework.data.domain.AuditorAware;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** Mutates only the confirmed delivery settings on the locked, workspace-owned catalog row. */
@Service
@RequiredArgsConstructor
public class CodeLocationService {
    private final EntityManager entities;
    private final AuditorAware<String> auditor;

    @Transactional(readOnly = true)
    public CodeLocationSettings read(long entityId) {
        var row = load(entityId, LockModeType.NONE);
        return CodeLocationSettings.read(row.get("workspace", String.class), entityId,
                row.get("metadata", JsonNode.class));
    }

    @Transactional
    public CodeLocationSettings replace(long entityId, JsonNode request, String expectedRevision) {
        return change(entityId, expectedRevision, metadata -> CodeLocationSettings.replace(metadata, request));
    }

    @Transactional
    public CodeLocationSettings delete(long entityId, String locationId, String expectedRevision) {
        return change(entityId, expectedRevision, metadata -> CodeLocationSettings.delete(metadata, locationId));
    }

    private CodeLocationSettings change(long entityId, String expectedRevision, UnaryOperator<JsonNode> edit) {
        var row = load(entityId, LockModeType.PESSIMISTIC_WRITE);
        var workspace = row.get("workspace", String.class);
        var current = row.get("metadata", JsonNode.class);
        if (expectedRevision != null
                && !expectedRevision.equals(CodeLocationSettings.confirmed(current).revision(workspace, entityId))) {
            throw new ResponseStatusException(HttpStatus.PRECONDITION_FAILED, "Delivery settings changed");
        }
        var updated = edit.apply(current);
        if (!Objects.equals(current, updated)) {
            // A full entity save would rewrite unrelated catalog columns through their lossy converters.
            // This targeted update bypasses JPA callbacks, so use the same actor and timestamp explicitly.
            int changes = entities.createQuery("""
                    update ObserveEntity e set e.hertzbeat = :metadata, e.modifier = :actor, e.gmtUpdate = :time
                    where e.id = :id and e.workspaceId = :workspace
                    """).setParameter("metadata", updated)
                    .setParameter("actor", auditor.getCurrentAuditor().orElse(row.get("modifier", String.class)))
                    .setParameter("time", LocalDateTime.now())
                    .setParameter("id", entityId).setParameter("workspace", workspace)
                    .executeUpdate();
            if (changes != 1) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Entity changed during update");
            }
        }
        return CodeLocationSettings.read(workspace, entityId, updated);
    }

    private Tuple load(long entityId, LockModeType lock) {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || workspace.isBlank()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Workspace unavailable");
        }
        if (entityId <= 0) {
            throw new IllegalArgumentException("Invalid entity ID");
        }
        var row = entities.createQuery("""
                select e.workspaceId as workspace, e.hertzbeat as metadata, e.modifier as modifier
                from ObserveEntity e where e.id = :id and e.workspaceId = :workspace
                """, Tuple.class)
                .setParameter("id", entityId).setParameter("workspace", workspace)
                .setLockMode(lock).getSingleResultOrNull();
        // The database collation can match workspace names differing only in case.
        if (row == null || !workspace.equals(row.get("workspace", String.class))) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Entity not found");
        }
        return row;
    }
}
