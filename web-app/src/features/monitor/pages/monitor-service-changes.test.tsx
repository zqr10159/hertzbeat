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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ServiceEvidenceLink } from '@/shared/navigation/service-evidence-link';
import { buildServicesPath, parseServicesQuery } from '@/shared/navigation/services-path';
import { catalogStateSchema } from '@/shared/navigation/use-catalog-location';
import { observedServiceOrigin } from '../../services/model/services-navigation';
import type { MonitorMetricWorkbenchController } from '../model/monitor-detail-model';
import { MonitorDetailPage } from './monitor-detail-page';

const investigate = vi.hoisted(() =>
  vi.fn((monitorId: number, window: { from: number; to: number }) => ({
    monitorId,
    window: { start: window.from, end: window.to },
    alerts: { state: 'empty', activeCount: 0, previews: [] },
    binding: { state: 'empty', identity: null },
    collection: { state: 'empty', event: null }
  }))
);

vi.mock('../api/monitor-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/monitor-api')>()),
  loadMonitorDetail: (id: number) =>
    Promise.resolve({
      monitor: { id, name: 'Payment probe', app: 'website', instance: 'host', status: 2, labels: { token: 'drop' } },
      params: [],
      collector: null,
      grafanaDashboard: null,
      metrics: []
    }),
  loadMonitorInvestigation: investigate,
  loadMonitorMetricCatalog: () =>
    Promise.resolve({ metrics: [{ name: 'http', fields: [{ type: 0, field: 'status' }] }] }),
  loadFavoriteMetrics: () => Promise.resolve([]),
  loadRealtimeMetric: () => Promise.resolve({ fields: [], valueRows: [] }),
  loadHistoryMetric: () => Promise.resolve({ values: {} })
}));
vi.mock('../controller/use-monitor-capabilities', () => ({ useMonitorCapabilities: () => ({ canRead: true }) }));
vi.mock('../controller/use-monitor-metric-labels', () => ({ useMonitorMetricLabels: () => undefined }));
vi.mock('../controller/use-monitor-metric-layout-controller', () => ({
  useMonitorMetricLayoutController: () => ({ state: {}, actions: {} })
}));
vi.mock('@/features/runtime-status', () => ({
  useRuntimeStatusController: () => ({ state: 'ready', snapshot: { storage: { status: 'available' } } })
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../components/monitor-metric-workbench', () => ({
  MonitorMetricWorkbench: ({ actions, state }: MonitorMetricWorkbenchController) =>
    state.metricKey === 'http.status' && (
      <button onClick={() => actions.setHistoryChartRange(state.metricKey, '6h')}>6h</button>
    )
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  investigate.mockClear();
});

function mount(state?: unknown, service?: string) {
  const router = createMemoryRouter(
    [
      { path: '/monitors/:monitorId', element: <MonitorDetailPage /> },
      {
        path: '/observability/services',
        element: (
          <>
            <output>changes</output>
            <ServiceEvidenceLink to="/monitors/7">probe</ServiceEvidenceLink>
          </>
        )
      },
      { path: '/monitors', element: <output>list</output> }
    ],
    {
      initialEntries: [
        {
          pathname: service ? '/observability/services' : '/monitors/7',
          search: service
            ? new URL(service, 'https://hertzbeat.local').search
            : '?metric=http.status&history=1h&refresh=0&returnTo=%2Fmonitors%3FpageIndex%3D2&unknown=drop',
          state
        }
      ]
    }
  );
  render(
    <App>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </App>
  );
  return router;
}

it.each([1, 1_234_567, 86_400_000])(
  'investigates an exact %i ms service window and returns to its origin',
  async duration => {
    const end = 1_800_000_000_000;
    const start = end - duration;
    vi.spyOn(Date, 'now').mockReturnValue(end + 300_000);
    const timeZone = 'Asia/Seoul';
    const origin = { kind: 'alert', alertId: 11, start, end, timeZone, returnTo: '/alerts?status=firing' };
    const service = buildServicesPath({
      section: 'changes',
      observed: true,
      serviceName: 'checkout',
      environment: 'prod',
      start,
      end,
      timeZone,
      deploymentEvent: '["ci","abc"]',
      anchor: start
    });
    const router = mount({ serviceInvestigation: origin, extra: 'drop' }, service);
    fireEvent.click(screen.getByRole('link', { name: 'probe' }));
    await screen.findByRole('button', { name: '6h' });
    await waitFor(() => expect(router.state.location.search).toContain('metric=http.status'));
    expect(investigate).toHaveBeenCalledWith(7, { from: start, to: end }, expect.any(AbortSignal));
    expect(investigate).toHaveBeenCalledTimes(1);
    expect(router.state.location.search).not.toContain('returnTo');
    expect(JSON.stringify(router.state.location.state)).not.toContain('drop');
    fireEvent.click(screen.getByRole('button', { name: 'common.back' }));
    await screen.findByText('changes');
    const { pathname, search, state } = router.state.location;
    expect(pathname + search).toBe(service);
    expect(state).toMatchObject({ serviceInvestigation: origin });
  }
);

it('never restores a service visit onto another monitor', async () => {
  const end = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockReturnValue(end);
  const service = buildServicesPath({ section: 'changes', entityId: '3', start: 1000, end: 2000, timeZone: 'UTC' });
  const router = mount(undefined, service);
  fireEvent.click(screen.getByRole('link', { name: 'probe' }));
  await screen.findByRole('button', { name: '6h' });
  const state: unknown = router.state.location.state;
  investigate.mockClear();
  await act(() => router.navigate('/monitors/8?history=1h', { state }));
  await waitFor(() =>
    expect(investigate).toHaveBeenCalledWith(8, { from: end - 3600_000, to: end }, expect.any(AbortSignal))
  );
  fireEvent.click(screen.getByRole('button', { name: 'common.back' }));
  await screen.findByText('list');
});

it('reopens the originating service selection from its linked monitor without nesting return state', async () => {
  const end = 1_800_000_000_000;
  const start = end - 777_777;
  const timeZone = 'Asia/Seoul';
  const service = buildServicesPath({
    section: 'changes',
    entityId: '3',
    start,
    end,
    timeZone,
    deploymentEvent: '["ci","1"]'
  });
  const origin = { kind: 'alert', alertId: 11, start, end, timeZone, returnTo: '/alerts' };
  const router = mount({ serviceInvestigation: origin }, service);
  fireEvent.click(screen.getByRole('link', { name: 'probe' }));
  fireEvent.click(await screen.findByRole('button', { name: 'services.openChanges' }));
  await screen.findByText('changes');
  const { pathname, search, state } = router.state.location;
  expect(pathname + search).toBe(service);
  expect(state).toMatchObject({ serviceInvestigation: origin });
  expect(state).not.toHaveProperty('serviceMonitorReturn');
});

it.each([{ monitorId: 8 }, { history: '6h' }, { start: 1_799_999_000_000 }, { timeZone: 'bad/zone' }])(
  'ignores mismatched or invalid frozen state %o',
  async patch => {
    const end = 1_800_000_000_000;
    const now = end + 120_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    mount({
      serviceInvestigation: {
        kind: 'monitor',
        monitorId: 7,
        history: '1h',
        metric: 'http.status',
        refresh: 0,
        start: end - 3600_000,
        end,
        timeZone: 'UTC',
        returnTo: '/monitors',
        ...patch
      }
    });
    await waitFor(() =>
      expect(investigate).toHaveBeenCalledWith(7, { from: now - 3600_000, to: now }, expect.any(AbortSignal))
    );
    expect(investigate).toHaveBeenCalledTimes(1);
  }
);

it.each(['link', 'history'])('refetches the original selected investigation window on %s return', async mode => {
  const end = 1_800_000_000_000;
  const now = vi.spyOn(Date, 'now').mockReturnValue(end);
  const router = mount();
  await waitFor(() => expect(investigate).toHaveBeenCalled());
  const original = { from: end - 6 * 3600_000, to: end };
  fireEvent.click(await screen.findByRole('button', { name: '6h' }));
  await waitFor(() => expect(investigate).toHaveBeenLastCalledWith(7, original, expect.any(AbortSignal)));
  fireEvent.click(await screen.findByRole('button', { name: 'services.openChanges' }));
  await screen.findByText('changes');
  const location = router.state.location;
  const query = parseServicesQuery(new URLSearchParams(location.search));
  expect(query).toEqual({
    section: 'changes',
    monitorId: '7',
    resolve: true,
    start: original.from,
    end,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
  });
  expect(JSON.stringify(location)).not.toMatch(/unknown|drop|host|Payment probe/u);
  expect(location.state).toHaveProperty('serviceVisit.scope');
  const origin = observedServiceOrigin(query, catalogStateSchema.parse(location.state))!;
  expect(origin.label).toBe('monitor.detail');
  now.mockReturnValue(end + 120000);
  investigate.mockClear();
  await act(async () => {
    if (mode === 'link') await router.navigate(origin.path, { state: origin.state });
    else await router.navigate(-1);
  });
  await waitFor(() => expect(investigate).toHaveBeenCalledWith(7, original, expect.any(AbortSignal)));
  expect(investigate).toHaveBeenCalledTimes(1);
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({
    history: '6h',
    metric: 'http.status',
    refresh: '0',
    returnTo: '/monitors?pageIndex=2'
  });
  fireEvent.click(screen.getByRole('button', { name: 'common.back' }));
  await screen.findByText('list');
  expect(router.state.location.search).toBe('?pageIndex=2');
});
