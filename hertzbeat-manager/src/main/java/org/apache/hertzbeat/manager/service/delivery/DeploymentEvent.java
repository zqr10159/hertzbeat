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

import java.util.Locale;

/** A deployment reported by a producer. Its references are evidence, never trusted link configuration. */
public record DeploymentEvent(String eventId, String source, long time, String serviceName,
                              String serviceNamespace, String environment, String version, String status,
                              boolean rollback, String repositoryUrl, String commitSha, String pullRequest,
                              String pipelineId, String runUrl, String jobUrl, String deploymentUrl, String artifact) {
    public DeploymentEvent {
        commitSha = commitSha == null ? null : commitSha.toLowerCase(Locale.ROOT);
    }
}
