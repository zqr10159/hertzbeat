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

import type { ServicesQuery } from '@/shared/navigation/services-path';

export function changeKey(key: string) {
  return 'services.changes.' + key;
}

type Text = string | null | undefined;
export type ChangeIdentity = { serviceName: string; serviceNamespace?: Text; environment?: Text };
export type DeploymentEvent = ChangeIdentity & {
  eventId: string;
  source: string;
  time: number;
  version: string;
  status: 'SUCCESS' | 'FAILED' | 'STARTED' | 'CANCELLED';
  rollback: boolean;
  repositoryUrl?: Text;
  commitSha?: Text;
  pullRequest?: Text;
  pipelineId?: Text;
  runUrl?: Text;
  jobUrl?: Text;
  deploymentUrl?: Text;
  artifact?: Text;
};
export type ChangePoint = { time: number; requests: number; errors: number; latencyP95Ms?: number | null | undefined };
export type RequestGroup = {
  version?: Text;
  repositoryUrl?: Text;
  commitSha?: Text;
  requests: number;
  errors: number;
  sample?: { traceId: string; spanId: string; sampleTime: number } | null | undefined;
};
type Signal = 'traces' | 'logs' | 'metrics';
export type ObservedRelease = {
  version: string;
  firstSeen: number;
  lastSeen: number;
  signals: Signal[];
  revisions: { repositoryUrl: string; commitSha: string; signals: Signal[] }[];
};
export type ChangeContext = {
  workspaceId: string;
  start: number;
  end: number;
  state: 'ready' | 'ambiguous' | 'unbound';
  entityId?: Text;
  identity?: ChangeIdentity | null | undefined;
  candidates: ChangeIdentity[];
  events: DeploymentEvent[];
  previous?: DeploymentEvent | null | undefined;
  versions: ObservedRelease[];
  telemetry: 'ready' | 'unavailable';
  deployments: { time: number; version?: Text; logUid?: Text }[];
  truncated: boolean;
  trend: ChangePoint[];
  requestGroups: RequestGroup[];
  monitors: { id: string; name: string }[];
};
export type Release = {
  key: string;
  time: number;
  version?: Text;
  status: DeploymentEvent['status'];
  previous: boolean;
  logUid?: Text;
  event?: DeploymentEvent;
};

export function serviceTraffic(data: ChangeContext) {
  if (data.state !== 'ready' || data.telemetry !== 'ready' || data.truncated) return;
  const requests = data.trend.reduce((total, point) => total + point.requests, 0);
  const errors = data.trend.reduce((total, point) => total + point.errors, 0);
  if (!Number.isSafeInteger(requests) || !Number.isSafeInteger(errors) || errors > requests) return;
  // A late export between the two reads can change the totals. Keep the trend but drop disputed attribution.
  const groups = data.requestGroups;
  const complete =
    groups.reduce((sum, row) => sum + row.requests, 0) === requests &&
    groups.reduce((sum, row) => sum + row.errors, 0) === errors;
  return { requests, errors, groups: complete ? groups : undefined };
}

export function sameDeployment(left: ChangeIdentity, right: ChangeIdentity) {
  return (
    left.serviceName === right.serviceName &&
    (left.serviceNamespace ?? null) === (right.serviceNamespace ?? null) &&
    (left.environment ?? null) === (right.environment ?? null)
  );
}

type SourceVersion = Pick<RequestGroup, 'version' | 'repositoryUrl' | 'commitSha'>;

export function sameSourceVersion(left: SourceVersion, right: SourceVersion) {
  return (
    left.version === right.version && left.repositoryUrl === right.repositoryUrl && left.commitSha === right.commitSha
  );
}

export function matchesRevision(
  deployment: DeploymentEvent,
  expected: Pick<DeploymentEvent, 'source' | 'eventId' | 'version' | 'commitSha' | 'repositoryUrl'>
) {
  return (
    deployment.source === expected.source &&
    deployment.eventId === expected.eventId &&
    sameSourceVersion(deployment, expected)
  );
}

export function releases(context: ChangeContext): Release[] {
  const events = context.previous ? [...context.events, context.previous] : context.events;
  const rows: Release[] = events.map(event => ({
    key: JSON.stringify([event.source, event.eventId]),
    time: event.time,
    version: event.version,
    status: event.status,
    previous: event.time < context.start,
    event
  }));
  context.deployments.forEach(({ time, version, logUid }, index) => {
    rows.push({
      key: JSON.stringify(['otlp', time, logUid, index]),
      time,
      version,
      logUid,
      status: 'SUCCESS',
      previous: false
    });
  });
  return rows.sort((a, b) => b.time - a.time);
}

export function selectRelease(rows: Release[], anchor: number, selected?: string, truncated = false) {
  if (selected !== undefined) return rows.find(item => item.key === selected);
  const latest = rows.find(row => row.time <= anchor && row.status === 'SUCCESS');
  if (!latest || (truncated && latest.previous)) return;
  const conflict = rows.some(row => row.time === latest.time && row.status === 'SUCCESS' && row.key !== latest.key);
  return conflict ? undefined : latest;
}

export function candidateRevisions(rows: Release[], version: Text, observations: ObservedRelease[]) {
  const commits = new Map<string, Pick<DeploymentEvent, 'repositoryUrl' | 'commitSha'>>();
  if (!version) return [];
  const runtime = observations.find(item => item.version === version)?.revisions ?? [];
  const deployed = rows.flatMap(row =>
    row.version === version && row.status === 'SUCCESS' && row.event?.commitSha ? [row.event] : []
  );
  for (const item of [...deployed, ...runtime]) {
    const key = JSON.stringify([item.repositoryUrl, item.commitSha]);
    commits.set(key, item);
  }
  return Array.from(commits.values());
}

export function versionEvidence(selected: Release | undefined, rows: Release[], versions: ChangeContext['versions']) {
  if (!selected?.version || selected.status !== 'SUCCESS') return 'unknown';
  if (candidateRevisions(rows, selected.version, versions).length > 1) return 'ambiguous';
  return versions.some(item => item.version === selected.version) ? 'observed' : 'unobserved';
}

export function exactChangeQuery(query: ServicesQuery, identity: ChangeIdentity): ServicesQuery {
  return {
    observed: true,
    section: 'changes',
    serviceName: identity.serviceName,
    serviceNamespace: identity.serviceNamespace ?? undefined,
    environment: identity.environment ?? undefined,
    start: query.start,
    end: query.end,
    timeZone: query.timeZone ?? 'UTC',
    anchor: query.anchor,
    instance: query.instance,
    runtimeMetric: query.runtimeMetric,
    insightSource: query.insightSource,
    deploymentEvent: query.deploymentEvent,
    inspect: query.inspect
  };
}

export function pipelineLabel(row: Release | undefined, confirmedRun?: string) {
  if (!row) return '—';
  const label = row.event?.pipelineId ?? row.event?.source ?? 'CDEvents';
  const number = confirmedRun?.match(/\/(\d{1,20})$/u)?.[1];
  return number ? label + ' #' + number : label;
}
