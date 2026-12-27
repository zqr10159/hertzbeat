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
import {
  matchesRevision,
  sameDeployment,
  selectRelease,
  serviceTraffic,
  type ChangeContext,
  type ChangeIdentity,
  type DeploymentEvent,
  type RequestGroup,
  type Release
} from './service-changes';

type Deployment = Release & { event: DeploymentEvent };
export type Phase = Pick<ChangeContext, 'workspaceId' | 'entityId' | 'start' | 'end'> & {
  row: Deployment;
  prior?: DeploymentEvent | undefined;
};
export type PhaseResult = Phase & { evidence: PhaseEvidence };
export type GroupEvidence = RequestGroup & { role: 'target' | 'previous' | 'other' | 'unknown' };
export type PhaseEvidence =
  | { kind: 'measured' | 'mixed' | 'different' | 'unknown'; requests: number; errors: number; groups: GroupEvidence[] }
  | { kind: 'noRequests' | 'unavailable' | 'unverified' | 'loading' | 'outside' };

function uniqueSuccess(rows: Release[], row: Release | undefined, identity: ChangeIdentity): row is Deployment {
  return (
    !!row?.event &&
    row.status === 'SUCCESS' &&
    sameDeployment(identity, row.event) &&
    selectRelease(rows, row.time)?.key === row.key
  );
}

function sameArtifact(base: DeploymentEvent, restored: DeploymentEvent) {
  return (
    base.version === restored.version &&
    !!base.repositoryUrl &&
    base.repositoryUrl === restored.repositoryUrl &&
    !!base.commitSha &&
    base.commitSha === restored.commitSha &&
    !!base.artifact &&
    /^sha256:[0-9a-f]{64}$/u.test(base.artifact) &&
    base.artifact === restored.artifact
  );
}

function phase(data: ChangeContext, row: Deployment, next?: Release, prior?: DeploymentEvent): Phase {
  return {
    row,
    prior,
    workspaceId: data.workspaceId,
    entityId: data.entityId,
    // Neither side owns events with the same millisecond timestamp as a cutover.
    start: Math.max(data.start, row.time + 1),
    end: next ? Math.min(data.end, next.time - 1) : data.end
  };
}

export function rollbackPair(data: ChangeContext, rows: Release[], selected: Release | undefined) {
  const { identity } = data;
  if (data.state !== 'ready' || !identity || data.truncated || !uniqueSuccess(rows, selected, identity)) return;
  // Rows are newest first. An OTLP success also ends an interval, even without CI metadata.
  const successful = rows.filter(row => row.status === 'SUCCESS');
  const index = successful.findIndex(row => row.key === selected.key);
  const afterIndex = selected.event.rollback ? index : index - 1;
  const after = successful[afterIndex];
  const before = successful[afterIndex + 1];
  if (!uniqueSuccess(rows, after, identity) || !after.event.rollback || !uniqueSuccess(rows, before, identity)) return;
  const base = successful[afterIndex + 2];
  const baseline = uniqueSuccess(rows, base, identity) ? phase(data, base, before) : undefined;
  return {
    baseline,
    before: phase(data, before, after, baseline?.row.event),
    after: phase(data, after, successful[afterIndex - 1], before.event),
    restoredArtifact: !!baseline && sameArtifact(baseline.row.event, after.event)
  };
}

export function deploymentPlan(data: ChangeContext, rows: Release[], selected: Release | undefined) {
  const rollback = rollbackPair(data, rows, selected);
  if (rollback) return rollback;
  const { identity } = data;
  if (!identity || data.state !== 'ready' || data.telemetry !== 'ready' || data.truncated) return;
  if (!uniqueSuccess(rows, selected, identity) || selected.event.rollback) return;
  const successes = rows.filter(item => item.status === 'SUCCESS');
  const index = successes.findIndex(item => item.key === selected.key);
  const next = successes[index - 1];
  const prior = successes[index + 1];
  if (index < 0 || !uniqueSuccess(rows, prior, identity)) return;
  const before = phase(data, selected, next, prior.event);
  if (!phaseQuery(before)) return;
  return { before, baseline: phase(data, prior, selected), after: undefined, restoredArtifact: false };
}

export function phaseQuery({ row, start, end }: Phase): ServicesQuery | undefined {
  const { serviceName, serviceNamespace, environment, repositoryUrl, commitSha } = row.event;
  if (end <= start || !repositoryUrl || !commitSha || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commitSha)) return;
  return {
    serviceName,
    serviceNamespace: serviceNamespace ?? undefined,
    environment: environment ?? undefined,
    observed: true,
    start,
    end
  };
}

function sameWindow({ row, start, end, workspaceId, entityId }: Phase, data: ChangeContext) {
  const current = data.previous;
  const event = row.event;
  if (data.workspaceId !== workspaceId || (data.entityId ?? null) !== (entityId ?? null)) return false;
  if (data.start !== start || data.end !== end || !data.identity || !sameDeployment(event, data.identity)) return false;
  return (
    !!current && current.time === row.time && current.rollback === event.rollback && matchesRevision(current, event)
  );
}

export function phaseEvidence(phase: Phase, data: ChangeContext): PhaseEvidence {
  const traffic = serviceTraffic(data);
  if (!traffic?.groups || !sameWindow(phase, data)) return { kind: 'unavailable' };
  if (data.deployments.length || data.events.some(item => item.status === 'SUCCESS')) return { kind: 'unavailable' };
  const { requests, errors } = traffic;
  if (!requests) return { kind: 'noRequests' };
  const groups = traffic.groups.map(group => ({ ...group, role: requestRole(phase, data, group) }));
  groups.sort((a, b) => b.errors - a.errors || b.requests - a.requests);
  return { kind: trafficKind(groups), requests, errors, groups };
}

function trafficKind(groups: GroupEvidence[]) {
  if (groups.length > 1) return 'mixed';
  const role = groups[0]?.role;
  if (role === 'target') return 'measured';
  return role === 'unknown' ? 'unknown' : 'different';
}

export function rollbackFinding(evidence: PhaseEvidence) {
  if (!('groups' in evidence)) return;
  if (evidence.groups.some(group => group.role === 'previous')) return 'residual';
  if (evidence.kind === 'measured' && !evidence.errors) return 'noErrors';
}

function requestRole(phase: Phase, data: ChangeContext, group: RequestGroup): GroupEvidence['role'] {
  const { version, repositoryUrl, commitSha } = group;
  if (!version || !repositoryUrl || !commitSha) return 'unknown';
  const observed = data.versions.find(item => item.version === version && item.signals.includes('traces'));
  if (
    !observed?.revisions.some(
      item => item.repositoryUrl === repositoryUrl && item.commitSha === commitSha && item.signals.includes('traces')
    )
  )
    return 'unknown';
  const matches = (event?: DeploymentEvent) =>
    event?.version === version && event.repositoryUrl === repositoryUrl && event.commitSha === commitSha;
  if (matches(phase.row.event)) return 'target';
  return matches(phase.prior) ? 'previous' : 'other';
}
