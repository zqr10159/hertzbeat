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

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ServiceEvidenceLink } from './service-evidence-link';
import { exploreServiceState, serviceMonitorReturn, serviceReturnState } from './service-return-state';
import { buildServicesPath, type ServicesQuery } from './services-path';
import { serviceVisitScope, useCatalogLocation } from './use-catalog-location';

const session = vi.hoisted(() => ({ workspaceId: 'first', username: 'alice' }));
vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session }) }));
afterEach(() => {
  cleanup();
  session.workspaceId = 'first';
});
const window = { start: 1000, end: 45000, timeZone: 'Asia/Seoul' };
const origin = { kind: 'alert', alertId: 11, returnTo: '/alerts?status=firing', ...window };
const identity = { observed: true, serviceName: 'api', serviceNamespace: 'shop', environment: 'prod' };
const selected = { ...window, ...identity, section: 'changes', anchor: 1300, deploymentEvent: '["ci","1"]' } as const;
const path = buildServicesPath(selected);
function explore(returnTo = path) {
  return (
    '/explore?' +
    new URLSearchParams({
      signal: 'logs',
      serviceName: 'api',
      serviceNamespace: 'shop',
      environment: 'prod',
      start: '1200',
      end: '1350',
      timeZone: window.timeZone,
      servicesReturnTo: returnTo
    }).toString()
  );
}

function Origin() {
  const { state } = useCatalogLocation();
  return <output>{state?.serviceInvestigation?.kind ?? 'none'}</output>;
}

it('rejects a stale catalog scope even when the Explore address still matches the return address', () => {
  const serviceVisit = { owner: 'alice', scope: serviceVisitScope({ ...selected, environment: 'other' }) };
  const state = { serviceMapReturn: { path, catalog: { serviceVisit, serviceInvestigation: origin } } };
  expect(serviceReturnState(path, state)).toBeUndefined();
  expect(exploreServiceState(explore(), explore() + '&pageIndex=2', state, 'alice')).toBeUndefined();
});

function mount(to: string, source: ServicesQuery = selected) {
  const url = new URL(buildServicesPath(source), 'https://hertzbeat.local');
  const router = createMemoryRouter(
    [
      {
        path: '/observability/services',
        element: (
          <>
            <ServiceEvidenceLink to={to}>go</ServiceEvidenceLink>
            <Origin />
          </>
        )
      },
      { path: '/explore', element: <output>evidence</output> },
      { path: '/monitors/:monitorId', element: <output>monitor</output> }
    ],
    {
      initialEntries: [
        { pathname: url.pathname, search: url.search, state: { serviceInvestigation: origin, extra: 'drop' } }
      ]
    }
  );
  render(<RouterProvider router={router} />);
  return router;
}

it.each([
  selected,
  { ...selected, entityId: '19', resolve: true },
  {
    ...window,
    section: 'changes',
    monitorId: '7',
    resolve: true,
    anchor: 1300,
    deploymentEvent: selected.deploymentEvent
  }
] satisfies ServicesQuery[])('keeps the original selector when opening exact signal evidence for %o', async source => {
  const router = mount(explore(), source);
  fireEvent.click(screen.getByText('go'));
  await screen.findByText('evidence');
  const { search, state } = router.state.location;
  const params = new URLSearchParams(search);
  expect(params.get('start')).toEqual('1200');
  expect(params.get('servicesReturnTo')).toBe(buildServicesPath(source));
  expect(serviceReturnState(buildServicesPath(source), state)).toMatchObject({ serviceInvestigation: origin });
  expect(JSON.stringify(state)).not.toContain('drop');
});

it('does not restore old workspace state after a session change', async () => {
  const router = mount(explore());
  fireEvent.click(screen.getByText('go'));
  await screen.findByText('evidence');
  const { state, pathname, search } = router.state.location;
  const returned = serviceReturnState(path, state);
  expect(returned).toMatchObject({ serviceInvestigation: origin });
  session.workspaceId = 'other';
  expect(exploreServiceState(pathname + search, path, state, JSON.stringify(['other', 'alice']))).toBeUndefined();
  await act(() => router.navigate(path, { state: returned }));
  expect(screen.getByText('none')).toBeInTheDocument();
});

it('checks resolved monitor evidence in addition to its selector on every Explore transition', async () => {
  const source = { ...window, section: 'changes', monitorId: '7', resolve: true } as const;
  const router = mount(explore(buildServicesPath({ ...selected, insightSource: 'logs' })), source);
  fireEvent.click(screen.getByText('go'));
  await screen.findByText('evidence');
  const { state, pathname, search } = router.state.location;
  const current = pathname + search;
  const back = new URLSearchParams(search).get('servicesReturnTo')!;
  expect(new URL(back, 'https://hertzbeat.local').searchParams.get('insightSource')).toBe('logs');
  const owner = JSON.stringify(['first', 'alice']);
  expect(exploreServiceState(current, current + '&page=2', state, owner)).toBeDefined();
  expect(
    exploreServiceState(current, current.replace('environment=prod', 'environment=dev'), state, owner)
  ).toBeUndefined();
});

it.each([{ entityId: '12' }, { monitorId: '7' }, identity])(
  'restores the selected runtime metric without replacing the service selector %o',
  async selector => {
    const source = {
      ...window,
      section: 'changes',
      ...selector,
      anchor: selected.anchor,
      deploymentEvent: selected.deploymentEvent
    } as const;
    const metric = { insightSource: 'infrastructure', runtimeMetric: 'jvm_memory_used_bytes' } as const;
    const link = explore(buildServicesPath({ ...selected, ...metric })).replace('signal=logs', 'signal=metrics');
    const router = mount(link, source);
    fireEvent.click(screen.getByText('go'));
    await screen.findByText('evidence');
    const { search, state } = router.state.location;
    const back = new URLSearchParams(search).get('servicesReturnTo')!;
    const params = new URL(back, 'https://hertzbeat.local').searchParams;
    expect(params.get('runtimeMetric')).toBe(metric.runtimeMetric);
    expect(back).toBe(buildServicesPath({ ...source, ...metric }));
    expect(serviceReturnState(back, state)).toMatchObject({ serviceInvestigation: origin });
  }
);

it('requires matching monitor, workspace, exact window and catalog scope for a service return', async () => {
  const router = mount('/monitors/7');
  fireEvent.click(screen.getByText('go'));
  await screen.findByText('monitor');
  const owner = JSON.stringify(['first', 'alice']);
  const state: unknown = router.state.location.state;
  const visit = serviceMonitorReturn(state, 7, owner)!;
  expect(visit.window).toEqual({ from: window.start, to: window.end, timeZone: window.timeZone });
  expect(serviceMonitorReturn(state, 7, 'other')).toBeUndefined();
  expect(serviceMonitorReturn(state, 8, owner)).toBeUndefined();
  for (const stale of [
    '//evil.test',
    path + '&returnTo=//evil.test',
    buildServicesPath({ ...selected, environment: 'dev' }),
    buildServicesPath({ ...selected, end: window.start + 86_400_001 })
  ]) {
    expect(serviceMonitorReturn({ serviceMonitorReturn: { ...visit, path: stale } }, 7, owner)).toBeUndefined();
  }
});

it.each([
  '//evil.example/a',
  'https://evil.example',
  '/monitors/0',
  '/monitors/7?returnTo=//evil.example',
  '/explore/../login'
])('never renders an unsafe evidence target %s', to => {
  mount(to);
  expect(screen.queryByRole('link')).toBeNull();
});

it.each([{ environment: 'dev' }, { serviceName: 'another' }, { start: 999 }, { timeZone: 'UTC' }])(
  'does not forward origin to a conflicting %o',
  async patch => {
    const router = mount(explore(buildServicesPath({ ...selected, ...patch })));
    fireEvent.click(screen.getByText('go'));
    await screen.findByText('evidence');
    expect(router.state.location.state).toBeNull();
    expect(new URLSearchParams(router.state.location.search).has('servicesReturnTo')).toBe(false);
  }
);
