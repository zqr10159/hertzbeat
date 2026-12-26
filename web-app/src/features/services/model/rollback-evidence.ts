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
  type ChangeContext,
  type ChangeIdentity,
  type DeploymentEvent,
  type Release
} from './service-changes';

type Deployment = Release & { event: DeploymentEvent };
export type Phase = Pick<ChangeContext, 'workspaceId' | 'entityId' | 'start' | 'end'> & { row: Deployment };
export type PhaseResult = Phase & { evidence: PhaseEvidence };
export type PhaseEvidence =
  | { kind: 'measured'; requests: number; errors: number }
  | { kind: 'noRequests' | 'unavailable' | 'mixed' | 'unverified' | 'loading' | 'outside' };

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

export function rollbackPair(data: ChangeContext, rows: Release[], selected: Release | undefined) {
  const { identity, workspaceId, entityId } = data;
  if (data.state !== 'ready' || !identity || data.truncated || !uniqueSuccess(rows, selected, identity)) return;
  // Rows are newest first. An OTLP success also ends an interval, even without CI metadata.
  const successful = rows.filter(row => row.status === 'SUCCESS');
  const index = successful.findIndex(row => row.key === selected.key);
  const afterIndex = selected.event.rollback ? index : index - 1;
  const after = successful[afterIndex];
  const before = successful[afterIndex + 1];
  if (!uniqueSuccess(rows, after, identity) || !after.event.rollback || !uniqueSuccess(rows, before, identity)) return;
  const base = successful[afterIndex + 2];
  const phase = (row: Deployment, next?: Release): Phase => ({
    row,
    workspaceId,
    entityId,
    // Neither side owns events with the same millisecond timestamp as a cutover.
    start: Math.max(data.start, row.time + 1),
    end: next ? Math.min(data.end, next.time - 1) : data.end
  });
  const baseline = uniqueSuccess(rows, base, identity) ? phase(base, before) : undefined;
  return {
    baseline,
    before: phase(before, after),
    after: phase(after, successful[afterIndex - 1]),
    restoredArtifact: !!baseline && sameArtifact(baseline.row.event, after.event)
  };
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
  if (data.state !== 'ready' || data.telemetry !== 'ready' || data.truncated || !sameWindow(phase, data))
    return { kind: 'unavailable' };
  if (data.deployments.length || data.events.some(item => item.status === 'SUCCESS')) return { kind: 'unavailable' };
  const requests = data.trend.reduce((total, point) => total + point.requests, 0);
  const errors = data.trend.reduce((total, point) => total + point.errors, 0);
  if (!Number.isSafeInteger(requests) || errors > requests) return { kind: 'unavailable' };
  if (!requests) return { kind: 'noRequests' };
  const verified = verifyTraffic(data, phase.row.event);
  return verified ?? { kind: 'measured', requests, errors };
}

function verifyTraffic(data: ChangeContext, event: DeploymentEvent): PhaseEvidence | undefined {
  // Metrics may arrive from a drained process. Corroborate service request counts with traces only.
  const versions = data.versions.filter(version => version.signals.includes('traces'));
  const revisions = versions[0]?.revisions.filter(revision => revision.signals.includes('traces')) ?? [];
  if (versions.length > 1 || revisions.length > 1) return { kind: 'mixed' };
  if (
    versions[0]?.version !== event.version ||
    !revisions[0] ||
    revisions[0].repositoryUrl !== event.repositoryUrl ||
    revisions[0].commitSha !== event.commitSha
  )
    return { kind: 'unverified' };
}
