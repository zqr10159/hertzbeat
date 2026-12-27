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

import { describe, expect, it } from 'vitest';

import { parseTopologyQuery } from '@/features/topology/model/topology-model';
import { parseServicesQuery } from '@/shared/navigation/services-path';

import {
  buildAlertChangesLink,
  buildAlertInvestigationLogPath,
  buildAlertInvestigationMetricPath,
  buildAlertInvestigationTopologyPath,
  buildAlertInvestigationTracePath
} from './alert-investigation-handoff';
import type { AlertInvestigationSnapshot } from './alert-investigation-contract';
import { alertInvestigationSnapshot, alertReadyRoute } from './alert-investigation-test-fixtures';

describe('Alert investigation handoffs', () => {
  it('uses the authoritative service, exact window and alert anchor, independently of signal availability', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.window.anchor = 1001;
    snapshot.alert.labels = { 'service.name': 'stale', token: 'drop' };
    snapshot.topology.state = 'unavailable';
    const route = { ...alertReadyRoute(), returnTo: '/alerts?status=firing&pageIndex=3' };
    const link = buildAlertChangesLink(route, snapshot)!;
    const url = new URL(link.path, 'https://hertzbeat.local');
    expect(url.pathname).toBe('/observability/services');
    expect(parseServicesQuery(url.searchParams)).toEqual({
      section: 'changes',
      observed: true,
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'prod',
      entityId: '7',
      resolve: true,
      start: 1000,
      end: 2000,
      anchor: 1001,
      timeZone: 'UTC'
    });
    expect(link.state.serviceInvestigation).toMatchObject({
      kind: 'alert',
      alertId: 11,
      start: 1000,
      end: 2000,
      timeZone: 'UTC',
      returnTo: route.returnTo
    });
    expect(JSON.stringify(link)).not.toMatch(/stale|drop|http.server.duration/u);
  });

  it('carries recovery into the selected release summary without shortening the shared window', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert.status = 'resolved';
    snapshot.alert.endAt = 1700;
    const link = buildAlertChangesLink(alertReadyRoute(), snapshot)!;
    expect(link.state.serviceInvestigation).toMatchObject({ start: 1000, end: 2000, evidenceEnd: 1699 });
    expect(link.path).not.toContain('evidenceEnd');
    expect(link.query.end).toBe(2000);
  });

  it('uses the monitor selector on its own when the alert has no service name or entity', () => {
    const snapshot = alertInvestigationSnapshot();
    Object.assign(snapshot.identity.identity!, { serviceName: null, entityId: null, entityType: null });
    const link = buildAlertChangesLink(alertReadyRoute(), snapshot)!;
    const query = parseServicesQuery(new URL(link.path, 'https://hertzbeat.local').searchParams);
    expect(query).toEqual({
      section: 'changes',
      monitorId: '42',
      resolve: true,
      anchor: 1500,
      start: 1000,
      end: 2000,
      timeZone: 'UTC'
    });
  });

  it('keeps the alert service identity separate from a monitor binding lookup', () => {
    const snapshot = alertInvestigationSnapshot();
    Object.assign(snapshot.identity.identity!, { entityId: null, entityType: null });
    const link = buildAlertChangesLink(alertReadyRoute(), snapshot)!;
    const query = parseServicesQuery(new URL(link.path, 'https://hertzbeat.local').searchParams);
    expect(query).toMatchObject({
      section: 'changes',
      observed: true,
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'prod'
    });
    expect(query.monitorId).toBeUndefined();
  });

  it.each([{ serviceName: 'shop' }, { monitorId: 42 }, { entityId: 7 }])(
    'resolves available identity only for %o',
    identity => {
      const snapshot = alertInvestigationSnapshot();
      Object.assign(snapshot.identity.identity!, {
        serviceName: null,
        entityId: null,
        entityType: null,
        monitorId: null,
        serviceNamespace: null,
        deploymentEnvironment: null,
        ...identity
      });
      const link = buildAlertChangesLink(alertReadyRoute(), snapshot)!;
      const query = parseServicesQuery(new URL(link.path, 'https://hertzbeat.local').searchParams);
      expect(query).toMatchObject({ section: 'changes', resolve: true, anchor: 1500 });
      for (const [key, value] of Object.entries(identity)) expect(query).toHaveProperty(key, String(value));
    }
  );

  it('omits change links for malformed, missing and metric-only identities', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.identity.identity!.serviceName = 'x'.repeat(129);
    expect(buildAlertChangesLink(alertReadyRoute(), snapshot)).toBeUndefined();
    Object.assign(snapshot.identity.identity!, { serviceName: null, entityId: null, monitorId: null });
    expect(buildAlertChangesLink(alertReadyRoute(), snapshot)).toBeUndefined();
    snapshot.identity = { state: 'unavailable', reason: 'malformed_data', source: 'persisted_alert', identity: null };
    expect(buildAlertChangesLink(alertReadyRoute(), snapshot)).toBeUndefined();
  });

  it('uses snapshot identity rather than alert labels and preserves the exact Metric window', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert.labels = { 'service.name': 'stale', credential: 'private' };
    const url = new URL(buildAlertInvestigationMetricPath(alertReadyRoute(), snapshot)!, 'https://hertzbeat.local');

    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      signal: 'metrics',
      start: '1000',
      end: '2000',
      timeZone: 'UTC',
      entityId: '7',
      monitorId: '42',
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'prod'
    });
    expect(url.searchParams.has('credential')).toBe(false);
  });

  it('focuses an exact Log or Trace without dropping snapshot scope', () => {
    const route = alertReadyRoute();
    const snapshot = alertInvestigationSnapshot();
    const log = new URL(
      buildAlertInvestigationLogPath(route, snapshot, snapshot.logs.records[0]!)!,
      'https://hertzbeat.local'
    );
    const trace = new URL(
      buildAlertInvestigationTracePath(route, snapshot, snapshot.traces.traces[0]!)!,
      'https://hertzbeat.local'
    );

    expect(Object.fromEntries(log.searchParams)).toMatchObject({
      signal: 'logs',
      logRecordUid: 'log-1',
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '0123456789abcdef',
      start: '1000',
      end: '2000',
      timeZone: 'UTC',
      entityId: '7'
    });
    expect(Object.fromEntries(trace.searchParams)).toMatchObject({
      signal: 'traces',
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '0123456789abcdef',
      start: '1000',
      end: '2000',
      timeZone: 'UTC',
      entityId: '7'
    });
  });

  it('ignores empty span identifiers and logs from other traces', () => {
    const snapshot = alertInvestigationSnapshot();
    const trace = snapshot.traces.traces[0]!;
    const log = snapshot.logs.records[0]!;
    for (const item of [
      { ...log, spanId: '0'.repeat(16) },
      { ...log, traceId: 'b'.repeat(32) },
      { ...log, severityNumber: 9, severityText: 'INFO' }
    ]) {
      snapshot.logs.records = [item];
      const path = buildAlertInvestigationTracePath(alertReadyRoute(), snapshot, trace);
      expect(new URL(path!, 'https://hertzbeat.local').searchParams.has('spanId')).toBe(false);
    }
  });

  it('keeps service filters for an active monitor without sending a partial entity scope to Explore', () => {
    const route = { ...alertReadyRoute(), returnTo: '/alerts?status=resolved&pageIndex=0&pageSize=8' };
    const snapshot = alertInvestigationSnapshot();
    Object.assign(snapshot.identity.identity!, { entityId: null, entityType: null });
    const paths = [
      buildAlertInvestigationLogPath(route, snapshot, snapshot.logs.records[0]!),
      buildAlertInvestigationTracePath(route, snapshot, snapshot.traces.traces[0]!)
    ];
    for (const path of paths) {
      const params = new URL(path!, 'https://hertzbeat.local').searchParams;
      expect(params.has('monitorId')).toBe(false);
      expect(params.has('entityId')).toBe(false);
      expect(Object.fromEntries(params)).toMatchObject({
        serviceName: 'checkout',
        serviceNamespace: 'commerce',
        environment: 'prod',
        returnTo:
          '/alerts/11/investigate?start=1000&end=2000&timeZone=UTC&returnTo=' + encodeURIComponent(route.returnTo)
      });
    }
  });

  it('opens Topology only from ready evidence and a typed safe entity identity', () => {
    const route = alertReadyRoute();
    const snapshot = alertInvestigationSnapshot();
    const url = new URL(buildAlertInvestigationTopologyPath(route, snapshot)!, 'https://hertzbeat.local');
    expect(parseTopologyQuery(url.searchParams)).toMatchObject({
      focusEntityId: 7,
      environment: 'prod',
      sourceKind: 'otel',
      timeZone: 'UTC',
      window: { from: 1_000, to: 2_000 }
    });

    const unavailable = {
      ...snapshot,
      topology: {
        state: 'unavailable',
        reason: 'identity_unavailable',
        source: 'greptime_semantic_graph',
        edges: [],
        truncated: false
      }
    } as AlertInvestigationSnapshot;
    expect(buildAlertInvestigationTopologyPath(route, unavailable)).toBeUndefined();
    snapshot.identity.identity!.entityType = null;
    expect(buildAlertInvestigationTopologyPath(route, snapshot)).toBeUndefined();
  });

  it('suppresses Metrics when no usable authoritative query context exists', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.identity.identity = {
      serviceName: null,
      serviceNamespace: null,
      deploymentEnvironment: null,
      entityId: null,
      entityType: null,
      monitorId: null,
      metricName: 'cpu.usage',
      metricQuery: null
    };
    expect(buildAlertInvestigationMetricPath(alertReadyRoute(), snapshot)).toBeUndefined();
  });
});
