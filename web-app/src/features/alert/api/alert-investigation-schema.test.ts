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

import type { AlertInvestigationSnapshot } from '../model/alert-investigation-contract';

import { AlertInvestigationContractError, parseAlertInvestigation } from './alert-investigation-schema';

const window = { from: 1_784_249_160_000, to: 1_784_250_960_000 };

describe('Alert investigation schema', () => {
  it('accepts the strict ready composite without losing decimal nanoseconds', () => {
    const result = parseAlertInvestigation(readySnapshot(), 11, window);

    expect(result.traces.traces[0]?.startTimeUnixNano).toBe('1784249160000000000');
    expect(result.logs.records[0]?.timeUnixNano).toBe('1784249160000000000');
    expect(result.window).toEqual({ start: window.from, end: window.to, anchor: 1_784_250_060_000 });
  });

  it('keeps the observation at the anchor separate from a later successful collection', () => {
    const value = readySnapshot();
    const event = value.collection.event!;
    const atAlert = { ...event, observedAt: value.window.anchor };
    const latest = { ...event, observedAt: window.to - 1, outcome: 'SUCCESS', failureClass: 'NONE' };
    const collection = { ...value.collection, event: latest, atAlert };

    expect(parseAlertInvestigation({ ...value, collection }, 11, window).collection).toEqual(collection);
  });

  it('accepts an observation at the inclusive window start reused in both slots', () => {
    const value = readySnapshot();
    const event = { ...value.collection.event!, observedAt: window.from };
    value.collection = { ...value.collection, event, atAlert: { ...event } };
    expect(parseAlertInvestigation(value, 11, window).collection).toEqual(value.collection);
  });

  it('allows a successful observation when the anchor is the first millisecond of the window', () => {
    const value = readySnapshot();
    value.window.anchor = window.from;
    value.alert.startAt = window.from;
    value.collection.atAlert = { ...collectionEvent(window.from), outcome: 'SUCCESS', failureClass: 'NONE' };

    expect(parseAlertInvestigation(value, 11, window).collection).toEqual(value.collection);
  });

  it('accepts a missing anchor observation without losing later evidence', () => {
    const value = readySnapshot();
    value.collection.atAlert = null;
    expect(parseAlertInvestigation(value, 11, window).collection).toEqual(value.collection);
  });

  it.each(['empty', 'unavailable'] as const)('rejects an anchor observation for %s evidence', state => {
    const value = readySnapshot();
    const reason = state === 'empty' ? 'no_data' : 'storage_unavailable';
    const collection = { ...value.collection, state, reason, event: null };
    expect(() => parseAlertInvestigation({ ...value, collection }, 11, window)).toThrow(
      AlertInvestigationContractError
    );
  });

  it('rejects conflicting observations at the same timestamp', () => {
    const value = readySnapshot();
    value.collection.event = { ...value.collection.atAlert!, outcome: 'SUCCESS' };
    expect(() => parseAlertInvestigation(value, 11, window)).toThrow(AlertInvestigationContractError);
  });

  it('preserves persisted alert times beyond the evidence window without moving its anchor', () => {
    const value = readySnapshot();
    const alert = { ...value.alert, status: 'resolved', startAt: window.from - 500, endAt: window.to + 1 };
    const snapshot = parseAlertInvestigation({ ...value, alert }, 11, window);

    expect(snapshot.alert).toEqual(alert);
    expect(snapshot.window).toEqual(value.window);
  });

  it('accepts canonical empty and unavailable evidence without synthesizing payloads', () => {
    const value = readySnapshot();
    setAtPath(value, ['identity'], {
      state: 'unavailable',
      reason: 'identity_unavailable',
      source: 'persisted_alert',
      identity: null
    });
    setAtPath(value, ['metrics'], emptyList('otlp_metrics'));
    setAtPath(value, ['logs'], emptyList('greptime_logs', 'records'));
    setAtPath(value, ['traces'], unavailableList('greptime_traces', 'traces'));
    setAtPath(value, ['topology'], emptyList('greptime_semantic_graph', 'edges'));
    setAtPath(value, ['collection'], {
      state: 'unavailable',
      reason: 'storage_unavailable',
      source: 'greptime_collection_events',
      event: null,
      atAlert: null
    });

    expect(parseAlertInvestigation(value, 11, window)).toEqual(value);
  });

  it('accepts malformed unavailable identity and an entityId-only authoritative identity', () => {
    const malformed = readySnapshot();
    malformed.collection = {
      ...malformed.collection,
      state: 'unavailable',
      reason: 'malformed_data',
      event: null,
      atAlert: null
    };
    setAtPath(malformed, ['identity'], {
      state: 'unavailable',
      reason: 'malformed_data',
      source: 'persisted_alert',
      identity: null
    });
    expect(parseAlertInvestigation(malformed, 11, window).identity).toMatchObject({
      state: 'unavailable',
      reason: 'malformed_data'
    });

    const entityOnly = readySnapshot();
    entityOnly.collection = {
      ...entityOnly.collection,
      state: 'unavailable',
      reason: 'identity_unavailable',
      event: null,
      atAlert: null
    };
    setAtPath(entityOnly, ['identity', 'identity'], {
      serviceName: null,
      serviceNamespace: null,
      deploymentEnvironment: null,
      entityId: 7,
      entityType: null,
      monitorId: null,
      metricName: null,
      metricQuery: null
    });
    expect(parseAlertInvestigation(entityOnly, 11, window).identity.identity?.entityId).toBe(7);
  });

  it('accepts frozen metric limits and the persisted unknown collection duration sentinel', () => {
    const atBoundary = readySnapshot();
    const series = atBoundary.metrics.series[0];
    if (!series || !atBoundary.collection.event) throw new Error('Ready evidence fixture expected');
    series.points = Array.from({ length: 1_440 }, (_, index) => ({ timestamp: window.from + index, value: index }));
    atBoundary.metrics.series = Array.from({ length: 20 }, (_, index) => ({ ...series, name: `metric.${index}` }));
    atBoundary.collection.event.durationMillis = -1;
    expect(() => parseAlertInvestigation(atBoundary, 11, window)).not.toThrow();

    const tooManySeries = structuredClone(atBoundary);
    tooManySeries.metrics.series.push({ ...series, name: 'metric.20' });
    expect(() => parseAlertInvestigation(tooManySeries, 11, window)).toThrow(AlertInvestigationContractError);

    const tooManyPoints = readySnapshot();
    const firstSeries = tooManyPoints.metrics.series[0];
    if (!firstSeries) throw new Error('Metric fixture expected');
    firstSeries.points = Array.from({ length: 1_441 }, (_, index) => ({
      timestamp: window.from + index,
      value: index
    }));
    expect(() => parseAlertInvestigation(tooManyPoints, 11, window)).toThrow(AlertInvestigationContractError);
  });

  it.each(invalidCases)('rejects %s', (_label, mutate) => {
    const value = readySnapshot();
    mutate(value);
    expect(() => parseAlertInvestigation(value, 11, window)).toThrow(AlertInvestigationContractError);
  });
});

function readySnapshot(): AlertInvestigationSnapshot {
  return {
    alertId: 11,
    window: { start: window.from, end: window.to, anchor: 1_784_250_060_000 },
    alert: {
      name: 'Checkout latency',
      status: 'firing',
      severity: 'critical',
      startAt: 1_784_250_050_000,
      endAt: null,
      summary: 'Latency exceeded threshold',
      content: 'Checkout p95 latency is above 500 ms.',
      labels: { team: 'commerce' },
      annotations: { runbook: 'Inspect checkout dependencies.' }
    },
    identity: {
      state: 'ready',
      reason: 'observed',
      source: 'persisted_alert',
      identity: {
        serviceName: 'checkout',
        serviceNamespace: 'commerce',
        deploymentEnvironment: 'prod',
        entityId: 7,
        entityType: 'service',
        monitorId: 42,
        metricName: 'http.server.duration',
        metricQuery: 'service.name="checkout"'
      }
    },
    metrics: {
      state: 'ready',
      reason: 'observed',
      source: 'otlp_metrics',
      series: [
        {
          name: 'http.server.duration',
          labels: { service: 'checkout' },
          points: [{ timestamp: window.from, value: 1 }]
        }
      ],
      truncated: false
    },
    logs: {
      state: 'ready',
      reason: 'observed',
      source: 'greptime_logs',
      records: [logRecord()],
      truncated: false
    },
    traces: {
      state: 'ready',
      reason: 'observed',
      source: 'greptime_traces',
      traces: [
        {
          traceId: '0123456789abcdef0123456789abcdef',
          startTimeUnixNano: '1784249160000000000',
          durationNanos: '3000000000',
          status: 'error',
          spanCount: 7,
          serviceName: 'checkout'
        }
      ],
      truncated: false
    },
    topology: {
      state: 'ready',
      reason: 'observed',
      source: 'greptime_semantic_graph',
      edges: [
        {
          observedAt: window.from,
          sourceType: 'service',
          sourceId: '7',
          targetType: 'service',
          targetId: '8',
          relationType: 'calls',
          provenance: 'trace',
          confidence: 0.9,
          requestCount: 12,
          errorCount: 2
        }
      ],
      truncated: false
    },
    collection: {
      state: 'ready',
      reason: 'observed',
      source: 'greptime_collection_events',
      event: collectionEvent(window.to - 1),
      atAlert: collectionEvent(window.from + 1)
    }
  };
}

function collectionEvent(observedAt: number): NonNullable<AlertInvestigationSnapshot['collection']['event']> {
  return {
    observedAt,
    durationMillis: 120,
    outcome: 'FAILURE',
    collectorId: 'collector-1',
    target: 'checkout:8080',
    metricSet: 'http',
    failureClass: 'UNREACHABLE',
    phase: 'CONNECT',
    fieldCount: 4,
    rowCount: 0
  };
}

type Mutator = (value: unknown) => void;
const invalidCases: ReadonlyArray<readonly [string, Mutator]> = [
  ['mismatched alert', value => setAtPath(value, ['alertId'], 12)],
  ['omitted onset', value => setAtPath(value, ['alert', 'startAt'], undefined)],
  ['omitted recovery', value => setAtPath(value, ['alert', 'endAt'], undefined)],
  ['string recovery', value => setAtPath(value, ['alert', 'endAt'], '1700000000000')],
  ['fractional onset', value => setAtPath(value, ['alert', 'startAt'], 1.5)],
  ['unrenderable recovery', value => setAtPath(value, ['alert', 'endAt'], 8_640_000_000_000_001)],
  ['mismatched window', value => setAtPath(value, ['window', 'end'], window.to - 1)],
  ['anchor outside window', value => setAtPath(value, ['window', 'anchor'], window.to)],
  ['ready list without evidence', value => setAtPath(value, ['logs', 'records'], [])],
  ['non-ready list with payload', value => setAtPath(value, ['logs', 'state'], 'empty')],
  ['non-ready truncated evidence', value => setAtPath(value, ['metrics', 'state'], 'empty')],
  ['forged trace id', value => setAtPath(value, ['traces', 'traces', '0', 'traceId'], 'ABC')],
  ['numeric trace nanoseconds', value => setAtPath(value, ['traces', 'traces', '0', 'durationNanos'], 42)],
  [
    'out-of-window metric point',
    value => setAtPath(value, ['metrics', 'series', '0', 'points', '0', 'timestamp'], window.to)
  ],
  ['out-of-window topology edge', value => setAtPath(value, ['topology', 'edges', '0', 'observedAt'], window.to)],
  ['omitted anchor evidence', value => setAtPath(value, ['collection', 'atAlert'], undefined)],
  ['collection without monitor', value => setAtPath(value, ['identity', 'identity', 'monitorId'], null)],
  ['ready with no latest event', value => setAtPath(value, ['collection', 'event'], null)],
  ['latest at exclusive end', value => setAtPath(value, ['collection', 'event', 'observedAt'], window.to)],
  ['latest before anchor event', value => setAtPath(value, ['collection', 'event', 'observedAt'], window.from)],
  ['anchor event before start', value => setAtPath(value, ['collection', 'atAlert', 'observedAt'], window.from - 1)],
  ['anchor event after trigger', value => setAtPath(value, ['collection', 'atAlert', 'observedAt'], 1_784_250_060_001)],
  ['unknown outcome', value => setAtPath(value, ['collection', 'event', 'outcome'], 'ok')],
  ['unknown anchor outcome', value => setAtPath(value, ['collection', 'atAlert', 'outcome'], 'failure')],
  ['malformed anchor duration', value => setAtPath(value, ['collection', 'atAlert', 'durationMillis'], -2)],
  ['wrong evidence source', value => setAtPath(value, ['collection', 'source'], 'current_alerts')],
  ['unknown wire field', value => setAtPath(value, ['alert', 'credential'], 'secret')]
];

function logRecord() {
  return {
    logRecordUid: 'log-1',
    timeUnixNano: '1784249160000000000',
    observedTimeUnixNano: null,
    severityNumber: 17,
    severityText: 'ERROR',
    body: 'checkout failed',
    traceId: '0123456789abcdef0123456789abcdef',
    spanId: '0123456789abcdef',
    identity: {
      workspaceId: 'default',
      entityId: '7',
      entityType: 'service',
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      deploymentEnvironment: 'prod'
    },
    attributes: {},
    resourceAttributes: {}
  };
}

function emptyList(source: string, payload = 'series') {
  return { state: 'empty', reason: 'no_data', source, [payload]: [], truncated: false };
}

function unavailableList(source: string, payload: string) {
  return { state: 'unavailable', reason: 'storage_unavailable', source, [payload]: [], truncated: false };
}

function setAtPath(root: unknown, path: readonly string[], value: unknown) {
  let cursor = root;
  for (const segment of path.slice(0, -1)) {
    if (!isRecord(cursor)) throw new Error(`Missing test path segment: ${segment}`);
    cursor = cursor[segment];
  }
  const property = path.at(-1);
  if (!property || !isRecord(cursor)) throw new Error('Invalid test mutation path');
  cursor[property] = value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}
