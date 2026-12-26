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

package org.apache.hertzbeat.manager.dao;

import java.util.List;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignment;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;

/** Reverse catalog lookups for a service's assigned names and active monitors. */
public interface ServiceChangeCatalogDao extends Repository<ServiceAssignment, String> {

    @Query("""
            select a from ServiceAssignment a
            where a.workspaceId = :workspace and a.entityId = :entityId and a.assignmentMode = 'assigned'
            order by a.serviceName, a.serviceNamespace, a.serviceKey
            """)
    List<ServiceAssignment> assignments(String workspace, long entityId, Pageable page);

    @Query("""
            select m from EntityMonitorBind b, Monitor m, ObserveEntity e
            where b.entityId = e.id and b.monitorId = m.id and b.status = 'active'
              and e.id = :entityId and e.workspaceId = :workspace and m.workspaceId = :workspace
            order by m.name, m.id
            """)
    List<Monitor> monitors(String workspace, long entityId, Pageable page);
}
