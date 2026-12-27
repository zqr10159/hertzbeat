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

import { buildExplorePath } from '@/features/explore';
import { buildTopologyInvestigationPath } from '@/features/topology/navigation';
import { alertInvestigationPath } from '@/shared/navigation/app-paths';
import { buildServicesPath, validServiceChangeHints } from '@/shared/navigation/services-path';
import type { ServiceInvestigationOrigin } from '@/shared/navigation/use-catalog-location';

import type {
  AlertInvestigationIdentity,
  AlertInvestigationLogRecord,
  AlertInvestigationSnapshot,
  AlertInvestigationTraceSummary
} from './alert-investigation-contract';
import { alertErrorSample } from './alert-error-sample';
import { alertLifecycle } from './alert-investigation-header';
import type { AlertInvestigationRoute } from './alert-investigation-route';

type ReadyRoute = Extract<AlertInvestigationRoute, { kind: 'ready' }>;

export function buildAlertChangesLink(route: ReadyRoute, snapshot: AlertInvestigationSnapshot) {
  const { monitorId, ...service } = exploreContext(snapshot.identity.identity) ?? {};
  if (!service.serviceName && !service.entityId && !monitorId) return;
  const scope = service.serviceName || service.entityId ? service : { monitorId };
  if (!validServiceChangeHints(scope)) return;
  const { from: start, to: end, timeZone } = route.window;
  const query = {
    ...scope,
    observed: !!service.serviceName,
    section: 'changes',
    resolve: true,
    anchor: snapshot.window.anchor,
    start,
    end,
    timeZone
  } as const;
  const path = buildServicesPath(query);
  const serviceInvestigation = {
    kind: 'alert',
    alertId: route.alertId,
    evidenceEnd: alertLifecycle(snapshot).evidenceEnd,
    returnTo: route.returnTo,
    start,
    end,
    timeZone
  } satisfies ServiceInvestigationOrigin;
  return { query, path, state: { serviceInvestigation } };
}

export function buildAlertInvestigationMetricPath(route: ReadyRoute, snapshot: AlertInvestigationSnapshot) {
  if (snapshot.metrics.state !== 'ready') return undefined;
  const context = exploreContext(snapshot.identity.identity);
  return context ? buildSignalPath(route, 'metrics', context) : undefined;
}

export function buildAlertInvestigationLogPath(
  route: ReadyRoute,
  snapshot: AlertInvestigationSnapshot,
  record: AlertInvestigationLogRecord
) {
  if (
    snapshot.logs.state !== 'ready' ||
    !snapshot.logs.records.some(item => item.logRecordUid === record.logRecordUid)
  ) {
    return undefined;
  }
  return buildSignalPath(route, 'logs', exploreContext(snapshot.identity.identity) ?? {}, {
    logRecordUid: record.logRecordUid,
    traceId: record.traceId ?? undefined,
    spanId: record.spanId ?? undefined
  });
}

export function buildAlertInvestigationTracePath(
  route: ReadyRoute,
  snapshot: AlertInvestigationSnapshot,
  trace: AlertInvestigationTraceSummary
) {
  if (snapshot.traces.state !== 'ready' || !snapshot.traces.traces.some(item => item.traceId === trace.traceId)) {
    return undefined;
  }
  const sample = alertErrorSample(snapshot);
  const span = sample?.trace?.traceId === trace.traceId ? sample.record.spanId : undefined;
  return buildSignalPath(route, 'traces', exploreContext(snapshot.identity.identity) ?? {}, {
    traceId: trace.traceId,
    spanId: span && /^[0-9a-f]{16}$/u.test(span) && !/^0+$/u.test(span) ? span : undefined
  });
}

export function buildAlertInvestigationTopologyPath(route: ReadyRoute, snapshot: AlertInvestigationSnapshot) {
  const identity = snapshot.identity.identity;
  if (
    snapshot.topology.state !== 'ready' ||
    !identity?.entityId ||
    !identity.entityType ||
    !Number.isSafeInteger(identity.entityId)
  ) {
    return undefined;
  }
  return buildTopologyInvestigationPath({
    entityId: identity.entityId,
    window: route.window,
    timeZone: route.window.timeZone,
    ...(identity.deploymentEnvironment ? { environment: identity.deploymentEnvironment } : {})
  });
}

function buildSignalPath(
  route: ReadyRoute,
  signal: 'metrics' | 'logs' | 'traces',
  context: ReturnType<typeof exploreContext> extends infer Value ? NonNullable<Value> : never,
  selection: Record<string, string | undefined> = {}
) {
  const { from: start, to: end, timeZone } = route.window;
  const focused = signal !== 'metrics';
  return buildExplorePath({
    signal,
    timeRange: 'last-30m',
    start,
    end,
    timeZone,
    ...context,
    // A monitor alone cannot scope the background results list in Explore.
    monitorId: focused && !context.entityId ? undefined : context.monitorId,
    returnTo: focused
      ? alertInvestigationPath({ alertId: route.alertId, start, end, timeZone, returnTo: route.returnTo })
      : undefined,
    ...selection
  });
}

function exploreContext(identity: AlertInvestigationIdentity | null) {
  if (!identity) return undefined;
  const context = {
    ...(identity.entityId ? { entityId: String(identity.entityId) } : {}),
    ...(identity.monitorId ? { monitorId: String(identity.monitorId) } : {}),
    ...(identity.serviceName ? { serviceName: identity.serviceName } : {}),
    ...(identity.serviceNamespace ? { serviceNamespace: identity.serviceNamespace } : {}),
    ...(identity.deploymentEnvironment ? { environment: identity.deploymentEnvironment } : {})
  };
  return Object.keys(context).length > 0 ? context : undefined;
}
