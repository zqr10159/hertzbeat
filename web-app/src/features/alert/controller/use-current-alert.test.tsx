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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadMonitorInvestigation } from '@/features/monitor';
import { loadAlertInvestigation } from '../api/alert-investigation-api';
import { alertInvestigationSnapshot } from '../model/alert-investigation-test-fixtures';
import { useCurrentAlert } from './use-current-alert';

vi.mock('@/features/monitor', () => ({ loadMonitorInvestigation: vi.fn() }));
vi.mock('../api/alert-investigation-api', () => ({ loadAlertInvestigation: vi.fn() }));

const monitor = vi.mocked(loadMonitorInvestigation);
const exact = vi.mocked(loadAlertInvestigation);
const now = 10_000_000;
const key = ['alert-investigation', { workspaceId: 'one', alertId: 11 }];
let client: QueryClient;

function observation(observedAt: number, activeAt = 1_500) {
  return {
    monitorId: 42,
    window: { start: now - 900_000, end: now },
    collection: {
      state: 'ready',
      source: 'greptime_collection_events',
      event: {
        observedAt,
        outcome: 'SUCCESS',
        durationMillis: 1,
        collectorId: 'edge',
        target: 'target',
        metricSet: 'summary',
        failureClass: 'NONE',
        phase: 'UNKNOWN',
        fieldCount: 1,
        rowCount: 1
      }
    },
    alerts: {
      state: 'ready',
      source: 'current_alerts',
      scope: 'current',
      activeCount: 8,
      previews: [{ id: 11, status: 'firing', activeAt, severity: 'critical', summary: null }]
    },
    binding: { state: 'empty', identity: null }
  } satisfies Awaited<ReturnType<typeof loadMonitorInvestigation>>;
}

function start(snapshot = alertInvestigationSnapshot()) {
  client.setQueryData(key, snapshot);
  return renderHook(({ data, queryKey }) => useCurrentAlert(queryKey, data, now), {
    initialProps: { data: snapshot, queryKey: key },
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  });
}

async function advance(ms = 5) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('Current alert status', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    client = new QueryClient();
    monitor.mockReset();
    exact.mockReset();
  });
  afterEach(() => {
    cleanup();
    client.clear();
    vi.useRealTimers();
  });

  it('moves only the monitor window and keeps a firing alert through successful collections', async () => {
    monitor.mockResolvedValueOnce(observation(now - 100)).mockResolvedValueOnce(observation(now + 9_000));
    const { result } = start();
    await advance();
    expect(monitor).toHaveBeenCalledWith(42, { from: now - 900_000, to: now }, expect.any(AbortSignal));
    expect(result.current.current).toMatchObject({ checkedAt: now, failed: false, collection: { outcome: 'SUCCESS' } });
    await advance(10_000);
    expect(monitor).toHaveBeenLastCalledWith(42, { from: now - 890_000, to: now + 10_000 }, expect.any(AbortSignal));
    expect(result.current.current).toMatchObject({ checkedAt: now + 10_000, collection: { observedAt: now + 9_000 } });
    expect(client.getQueryData(key)).toMatchObject({ alert: { status: 'firing' }, window: { anchor: 1_500 } });
    expect(client.getQueryCache().getAll()).toHaveLength(2);
    expect(exact).not.toHaveBeenCalled();
  });

  it('reads the original alert when a preview belongs to another trigger and stops only after confirmed recovery', async () => {
    monitor.mockResolvedValueOnce(observation(now - 100)).mockResolvedValue(observation(now + 6_000, 1_700));
    const resolved = alertInvestigationSnapshot();
    resolved.alert = { ...resolved.alert, status: 'resolved', endAt: now + 4_000 };
    exact.mockResolvedValue(resolved);
    const { rerender, result } = start();
    await advance(10_005);
    expect(exact).toHaveBeenCalledWith(11, { from: 1_000, to: 2_000 }, expect.any(AbortSignal));
    expect(client.getQueryData(key)).toEqual(resolved);
    rerender({ data: resolved, queryKey: key });
    await advance(65_000);
    expect(result.current.current).toBeUndefined();
    expect(monitor).toHaveBeenCalledTimes(2);
    expect(exact).toHaveBeenCalledTimes(1);
  });

  it('keeps the previous verification time on a failed update and never falls back to trigger samples', async () => {
    monitor.mockResolvedValueOnce(observation(now - 100)).mockRejectedValue(new Error('offline'));
    exact.mockRejectedValue(new Error('offline'));
    const { result } = start();
    await advance(10_005);
    expect(result.current.current).toEqual({ checkedAt: now, failed: true, collection: undefined });
    expect(client.getQueryData(key)).toMatchObject({ alert: { status: 'firing' } });
  });

  it('can still verify alert status if the monitor endpoint is unavailable', async () => {
    monitor.mockRejectedValue(new Error('unavailable'));
    exact.mockResolvedValue(alertInvestigationSnapshot());
    const { result } = start();
    await advance(60_005);
    expect(exact).toHaveBeenCalledOnce();
    expect(result.current.current).toMatchObject({ checkedAt: now + 60_000, failed: false, collection: 'unavailable' });
  });

  it('avoids monitor reads without a verified binding and checks the exact alert less often', async () => {
    const data = alertInvestigationSnapshot();
    data.identity = { state: 'unavailable', source: 'persisted_alert', reason: 'identity_unavailable', identity: null };
    exact.mockResolvedValue(data);
    const { result } = start(data);
    await advance(59_000);
    expect(exact).not.toHaveBeenCalled();
    await advance(1_005);
    expect(result.current.current?.collection).toBeUndefined();
    expect(monitor).not.toHaveBeenCalled();
    expect(exact).toHaveBeenCalledOnce();
  });

  it('discards a pending observation when moving to another workspace', async () => {
    monitor.mockImplementation(() => new Promise(() => {}));
    const { rerender, result } = start();
    await advance();
    const signal = monitor.mock.calls[0]?.[2];
    rerender({
      data: alertInvestigationSnapshot(),
      queryKey: ['alert-investigation', { workspaceId: 'two', alertId: 11 }]
    });
    expect(signal?.aborted).toBe(true);
    expect(monitor).toHaveBeenCalledTimes(2);
    expect(result.current.current?.collection).toBeUndefined();
  });
});
