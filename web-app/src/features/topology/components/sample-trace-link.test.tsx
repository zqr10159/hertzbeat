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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { exploreServiceState } from '@/shared/navigation/service-return-state';
import { serviceEntryState } from '@/shared/navigation/service-visit';
import { buildServicesPath } from '@/shared/navigation/services-path';
import { SampleTraceLink } from './sample-trace-link';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

const window = { start: 1000, end: 8000, timeZone: 'Asia/Seoul' };
const selection = { ...window, section: 'changes', anchor: 1200, deploymentEvent: '["ci","7"]' } as const;
const deployment = buildServicesPath({ ...selection, serviceName: 'orders', environment: 'prod', observed: true });
const trace = {
  traceId: 'a'.repeat(32),
  spanId: 'b'.repeat(16),
  window: { from: 2000, to: 3000 },
  timeZone: window.timeZone,
  servicesReturnTo: deployment
};

it('returns a comparison trace to the original alert selection and frozen investigation', async () => {
  const path = buildServicesPath({ ...selection, monitorId: '7', resolve: true });
  const { pathname, search } = new URL(path, 'https://hertzbeat.local');
  const serviceInvestigation = { kind: 'alert', ...window, alertId: 11, returnTo: '/alerts?status=firing' } as const;
  const owner = JSON.stringify([null, null]);
  const catalog = serviceEntryState(path, { serviceInvestigation }, owner);
  const router = createMemoryRouter(
    [
      { path: pathname, element: <SampleTraceLink {...trace}>trace</SampleTraceLink> },
      { path: '/explore', element: <output>evidence</output> }
    ],
    { initialEntries: [{ pathname, search, state: { ...catalog, private: 'drop' } }] }
  );
  render(<RouterProvider router={router} />);
  fireEvent.click(screen.getByRole('link', { name: 'trace' }));
  await screen.findByText('evidence');
  const current = router.state.location;
  expect(Object.fromEntries(new URLSearchParams(current.search))).toMatchObject({
    servicesReturnTo: path,
    start: '2000',
    end: '3000',
    traceId: trace.traceId,
    spanId: trace.spanId
  });
  expect(exploreServiceState(current.pathname + current.search, path, current.state, owner)).toEqual(catalog);
});

it('still provides a direct comparison trace URL outside a router', () => {
  render(<SampleTraceLink {...trace}>trace</SampleTraceLink>);
  const link = screen.getByRole<HTMLAnchorElement>('link', { name: 'trace' });
  expect(new URL(link.href).searchParams.get('servicesReturnTo')).toBe(deployment);
});
