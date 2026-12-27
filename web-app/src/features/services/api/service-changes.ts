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

import { z } from 'zod';
import { apiMessageGet } from '@/core/http/api-message';
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { normalizeDeliveryUrl } from '@/shared/service-catalog/delivery-url';
import { sameDeployment, type ChangeContext, type ChangeIdentity } from '../model/service-changes';

const changesEndpoint = '/api/entities/services/observations/context/changes';
const time = z.number().int().positive().safe().max(8_640_000_000_000_000);
const text = z.string().min(1);
const id = z.union([z.string().regex(/^[1-9]\d*$/u), z.number().int().positive().safe()]).transform(String);
const identity = z.object({ serviceName: text, serviceNamespace: text.nullish(), environment: text.nullish() });
const event = identity.extend({
  eventId: text,
  source: text,
  time,
  version: text,
  status: z.enum(['SUCCESS', 'STARTED', 'FAILED', 'CANCELLED']),
  rollback: z.boolean(),
  repositoryUrl: text.nullish(),
  commitSha: text.nullish(),
  pullRequest: text.nullish(),
  pipelineId: text.nullish(),
  runUrl: text.nullish(),
  jobUrl: text.nullish(),
  deploymentUrl: text.nullish(),
  artifact: text.nullish()
});
const count = z.number().int().nonnegative().safe();
const signals = z
  .array(z.enum(['traces', 'logs', 'metrics']))
  .min(1)
  .max(3)
  .refine(value => new Set(value).size === value.length);
const revision = z.object({
  repositoryUrl: text.refine(url => normalizeDeliveryUrl(url, 'suggestion') === url),
  commitSha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u),
  signals
});
const failedRequest = z.object({
  traceId: z.string().regex(/^(?!0+$)[0-9a-f]{32}$/u),
  spanId: z.string().regex(/^(?!0+$)[0-9a-f]{16}$/u),
  sampleTime: time
});
const requestGroup = z
  .object({
    version: text.nullish(),
    repositoryUrl: revision.shape.repositoryUrl.nullish(),
    commitSha: revision.shape.commitSha.nullish(),
    requests: count.positive(),
    errors: count,
    sample: failedRequest.nullish()
  })
  .refine(
    row => !!row.repositoryUrl === !!row.commitSha && row.errors <= row.requests && (!row.sample || row.errors > 0)
  );
const observation = z
  .object({
    version: text,
    firstSeen: time,
    lastSeen: time,
    signals,
    revisions: z.array(revision).max(300)
  })
  .refine(row => row.revisions.every(ref => ref.signals.every(signal => row.signals.includes(signal))));
const changes = z.object({
  workspaceId: text,
  start: time,
  end: time,
  state: z.enum(['ready', 'ambiguous', 'unbound']),
  entityId: id.nullish(),
  identity: identity.nullish(),
  candidates: z.array(identity),
  events: z.array(event),
  previous: event.nullish(),
  versions: z
    .array(observation)
    .max(100)
    .refine(rows => new Set(rows.map(item => item.version)).size === rows.length),
  telemetry: z.enum(['ready', 'unavailable']),
  requestGroups: z
    .array(requestGroup)
    .max(100)
    .refine(rows => {
      const keys = rows.map(row => JSON.stringify([row.version, row.repositoryUrl, row.commitSha]));
      return new Set(keys).size === rows.length;
    }),
  deployments: z.array(z.object({ time, version: z.string().nullish(), logUid: z.string().nullish() })),
  trend: z.array(
    z.object({ time, requests: count, errors: count, latencyP95Ms: z.number().finite().nonnegative().nullish() })
  ),
  monitors: z.array(z.object({ id, name: text })),
  truncated: z.boolean()
});

export function changesParams(query: ServicesQuery) {
  const window = servicesExactWindow(query);
  if (!window || !(query.serviceName || query.monitorId || query.entityId)) return;
  const params = new URLSearchParams({ start: String(window.from), end: String(window.to) });
  for (const key of ['entityId', 'monitorId', 'serviceName', 'serviceNamespace', 'environment'] as const) {
    if (query[key]) params.set(key, query[key]);
  }
  if (query.resolve) params.set('resolve', 'true');
  return params.toString();
}

function matchesQuery(scope: ChangeIdentity, query: ServicesQuery) {
  if (query.observed && !query.resolve && query.serviceName && !query.entityId && !query.monitorId) {
    return sameDeployment(scope, {
      serviceName: query.serviceName,
      serviceNamespace: query.serviceNamespace,
      environment: query.environment
    });
  }
  return (
    (!query.serviceName || query.serviceName === scope.serviceName) &&
    (!query.serviceNamespace || query.serviceNamespace === scope.serviceNamespace) &&
    (!query.environment || query.environment === scope.environment)
  );
}

function emptySelection({ identity, previous, events, deployments, trend, versions, requestGroups }: ChangeContext) {
  return (
    !identity && !previous && [events, deployments, trend, versions, requestGroups].every(items => items.length === 0)
  );
}

function validScope(result: ChangeContext, query: ServicesQuery) {
  const scope = result.identity;
  if (result.state !== 'ready') return emptySelection(result);
  if (!scope || !matchesQuery(scope, query) || (query.entityId && query.entityId !== result.entityId)) return false;
  const inside = (value: number) => value >= result.start && value <= result.end;
  return validEvidence(result, scope, inside);
}

function validEvidence(result: ChangeContext, scope: ChangeIdentity, inside: (value: number) => boolean) {
  const prior = result.previous;
  if (prior && (prior.status !== 'SUCCESS' || prior.time >= result.start || !sameDeployment(scope, prior)))
    return false;
  return (
    result.events.every(row => inside(row.time) && sameDeployment(scope, row)) &&
    result.deployments.every(row => inside(row.time)) &&
    result.requestGroups.every(row => !row.sample || inside(row.sample.sampleTime)) &&
    result.versions.every(row => inside(row.firstSeen) && inside(row.lastSeen) && row.firstSeen <= row.lastSeen) &&
    result.trend.every(row => inside(row.time) && row.errors <= row.requests)
  );
}

export function parseChanges(value: unknown, query: ServicesQuery, workspace: string): ChangeContext {
  return changes
    .refine(
      data =>
        data.workspaceId === workspace &&
        data.start === query.start &&
        data.end === query.end &&
        validScope(data, query),
      'Inconsistent service change scope'
    )
    .parse(value);
}

export async function loadChanges(query: ServicesQuery, workspace: string, signal: AbortSignal) {
  const params = changesParams(query);
  if (!params || !workspace) throw new Error('Missing change scope');
  return parseChanges(await apiMessageGet(changesEndpoint + '?' + params, { signal }), query, workspace);
}
