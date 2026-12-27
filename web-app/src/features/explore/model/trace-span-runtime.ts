/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { normalizeDeliveryUrl } from '@/shared/service-catalog/delivery-url';
import type { RuntimeCommit } from '@/features/services';
import type {
  InvestigationTraceDetail,
  LogInvestigationViewState,
  TraceInvestigationViewState
} from './explore-investigation-contract';
import { investigationUnixNanoToEpochMillis } from './explore-investigation-model';

export type SpanRuntimeCommit = RuntimeCommit;

function reportedRepository(raw: string | undefined) {
  if (!raw || raw.trim() !== raw || !/^https:\/\/(?:[a-z0-9.-]+|\[[a-f\d:]+\])(?::\d+)?\//iu.test(raw)) return;
  const url = normalizeDeliveryUrl(raw, 'suggestion');
  if (!url || url.endsWith('.git')) return;
  return { url, name: url.split('/').slice(-2).join('/') };
}

function reportedRevision(resource: Record<string, string>) {
  const revision = resource['vcs.ref.head.revision'];
  const git = resource['git.commit.sha'];
  if (revision && git && revision !== git) return;
  const sha = revision || git;
  return sha && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(sha) ? sha : undefined;
}

export function spanRuntime(resource: Record<string, string>) {
  const value = resource['service.version'];
  const version = value?.trim() && value.length <= 512 && !/[\p{Cc}\p{Cf}]|:\/\//u.test(value) ? value : undefined;
  const repository = reportedRepository(resource['vcs.repository.url.full']);
  const commitSha = reportedRevision(resource);
  if (version || repository || commitSha) return { version, repository, commitSha };
}

function matchesResource(value: string | null, resource: string | undefined) {
  return !resource || value == null || resource === value;
}

type RuntimeResource = Pick<
  InvestigationTraceDetail['spans'][number],
  'resourceAttributes' | 'serviceName' | 'serviceNamespace' | 'deploymentEnvironment'
>;

function runtimeService(span: RuntimeResource) {
  const resource = span.resourceAttributes;
  const serviceName = span.serviceName ?? resource['service.name'];
  if (
    !serviceName ||
    !matchesResource(span.serviceName, resource['service.name']) ||
    !matchesResource(span.serviceNamespace, resource['service.namespace']) ||
    !matchesResource(span.deploymentEnvironment, resource['deployment.environment.name'])
  )
    return;
  return {
    serviceName,
    serviceNamespace: span.serviceNamespace || resource['service.namespace'] || undefined,
    environment: span.deploymentEnvironment || resource['deployment.environment.name'] || undefined
  };
}

export function traceCommitScope(state: TraceInvestigationViewState) {
  if (state.kind !== 'ready') return;
  const { selectedSpanId, gantt, window } = state.snapshot;
  if (!selectedSpanId || selectedSpanId !== state.route.spanId || gantt.state !== 'ready') return;
  const span = gantt.detail?.spans.find(item => item.spanId === selectedSpanId);
  if (!span) return;
  return runtimeScope(span, 'traces', span.startTimeUnixNano, window);
}

export function logCommitScope(state: LogInvestigationViewState) {
  if (state.kind !== 'ready') return;
  const { selectedLog, window } = state.snapshot;
  const log = selectedLog.log;
  if (selectedLog.state !== 'ready' || !log?.identity || log.logRecordUid !== state.route.logRecordUid) return;
  if (log.truncatedFields?.resourceAttributes?.length) return;
  const record = { ...log.identity, resourceAttributes: log.resourceAttributes };
  return runtimeScope(record, 'logs', log.timeUnixNano, window);
}

function runtimeScope(
  record: RuntimeResource,
  signal: 'traces' | 'logs',
  time: string,
  window: { start: number; end: number }
) {
  const runtime = spanRuntime(record.resourceAttributes);
  const identity = runtimeService(record);
  if (!identity || !runtime?.version || !runtime.repository || !runtime.commitSha) return;
  return {
    ...identity,
    signal,
    version: runtime.version,
    repositoryUrl: runtime.repository.url,
    commitSha: runtime.commitSha.toLowerCase(),
    sampleTime: investigationUnixNanoToEpochMillis(time),
    ...window
  };
}

export function confirmedCommit(
  runtime: NonNullable<ReturnType<typeof spanRuntime>>,
  result: SpanRuntimeCommit | undefined
) {
  const { repository, commitSha } = runtime;
  if (!repository || !commitSha || !runtime.version || result?.state !== 'verified' || !result.commit) return;
  if (result.repository !== repository.url) return;
  const target = result.commit;
  const revision = commitSha.toLowerCase();
  if (target === repository.url + '/commit/' + revision || target === repository.url + '/-/commit/' + revision)
    return target;
}
