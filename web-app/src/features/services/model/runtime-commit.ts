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

import { servicesExactWindow, validServiceChangeHints, type ServicesQuery } from '@/shared/navigation/services-path';
import { normalizeDeliveryUrl } from '@/shared/service-catalog/delivery-url';
import { deliveryLinks } from './delivery-links';
import type { DeliverySettings } from './delivery-settings';
import { pipelineLabel, releases, sameSourceVersion, selectRelease, type ChangeContext } from './service-changes';

export type RuntimeCommitScope = {
  signal: 'logs' | 'traces';
  serviceName: string;
  serviceNamespace?: string | undefined;
  environment?: string | undefined;
  start: number;
  end: number;
  version: string;
  repositoryUrl: string;
  commitSha: string;
  sampleTime: number | undefined;
};

export function runtimeQuery(scope: RuntimeCommitScope): ServicesQuery | undefined {
  const { serviceName, serviceNamespace, environment, start, end, version, repositoryUrl, commitSha } = scope;
  if (!serviceName || !validServiceChangeHints(scope) || !servicesExactWindow(scope)) return;
  if (!version.trim() || version.length > 512 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(commitSha)) return;
  if (!normalizeDeliveryUrl(repositoryUrl, 'suggestion')) return;
  return { serviceName, serviceNamespace, environment, start, end, observed: true };
}

export function runtimeRevision(scope: RuntimeCommitScope | undefined, data: ChangeContext | undefined) {
  if (!scope || !data) return;
  const repository = normalizeDeliveryUrl(scope.repositoryUrl, 'suggestion');
  const version = data.versions.find(item => item.version === scope.version);
  return version?.revisions.find(
    item =>
      item.repositoryUrl === repository &&
      item.commitSha === scope.commitSha.toLowerCase() &&
      item.signals.includes(scope.signal)
  );
}

export function runtimeBuild(scope: RuntimeCommitScope, data: ChangeContext, settings: DeliverySettings) {
  const { sampleTime } = scope;
  if (!sampleTime || sampleTime < data.start || sampleTime > data.end || data.truncated || data.telemetry !== 'ready')
    return;
  // A rollback may redeploy an earlier SHA. Check the success at the sample timestamp.
  const active = selectRelease(releases(data), sampleTime);
  const event = active?.event;
  if (!event || event.time === sampleTime || !sameSourceVersion(event, scope)) return;
  const { run } = deliveryLinks(event, settings);
  if (run) return { url: run, label: pipelineLabel(active, run) };
}
