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
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { buildServicesPath, parseServicesQuery, type ServicesQuery } from '@/shared/navigation/services-path';
import { useCatalogLocation } from '@/shared/navigation/use-catalog-location';
import { useServiceSections } from '../controller/use-service-changes';
import { ServiceSections } from './service-sections';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
const exact = { observed: true, serviceName: 'shop', serviceNamespace: 'web', environment: 'prod' };
const window = { start: 1000, end: 9000, timeZone: 'UTC' };
const selection = { ...window, anchor: 1010, deploymentEvent: '["ci","build-1"]', section: 'changes' } as const;
const origin = { kind: 'alert', alertId: 5, ...window, returnTo: '/alerts' };

function Tabs() {
  const query = parseServicesQuery(new URLSearchParams(useLocation().search));
  const state = useCatalogLocation().state;
  const open = useServiceSections();
  const resolved = query.monitorId ? { ...selection, ...exact } : query;
  return (
    <>
      <ServiceSections query={resolved} open={open} />
      <output>{state?.serviceInvestigation?.kind ?? 'none'}</output>
    </>
  );
}
function mount(source: ServicesQuery) {
  const url = new URL(buildServicesPath(source), 'https://hertzbeat.local');
  const router = createMemoryRouter([{ path: url.pathname, element: <Tabs /> }], {
    initialEntries: [{ pathname: url.pathname, search: url.search, state: { serviceInvestigation: origin } }]
  });
  render(<RouterProvider router={router} />);
  return router;
}

it.each([exact, { entityId: '7', resolve: true }, { monitorId: '42', resolve: true }])(
  'restores the original changes selection and origin across the overview for %o',
  async identity => {
    const source = { ...selection, ...identity };
    const router = mount(source);
    fireEvent.click(screen.getByRole('tab', { name: 'services.overview' }));
    await screen.findByRole('tab', { name: 'services.overview', selected: true });
    const overview = parseServicesQuery(new URLSearchParams(router.state.location.search));
    expect(overview).toMatchObject({ anchor: selection.anchor, ...window });
    expect(overview.section).toBeUndefined();
    expect(overview.deploymentEvent).toBeUndefined();
    expect(screen.getByText('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'services.changes.title' }));
    await screen.findByRole('tab', { name: 'services.changes.title', selected: true });
    expect(parseServicesQuery(new URLSearchParams(router.state.location.search))).toEqual(source);
    expect(screen.getByText('alert')).toBeInTheDocument();
  }
);
it('rejects a stale event and origin after the environment changes', async () => {
  const router = mount({ ...selection, ...exact });
  fireEvent.click(screen.getByRole('tab', { name: 'services.overview' }));
  await screen.findByRole('tab', { name: 'services.overview', selected: true });
  const changed = { ...window, ...exact, environment: 'dev' };
  await act(() => router.navigate(buildServicesPath(changed), { state: router.state.location.state }));
  expect(screen.getByText('none')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'services.changes.title' }));
  await screen.findByRole('tab', { name: 'services.changes.title', selected: true });
  expect(parseServicesQuery(new URLSearchParams(router.state.location.search))).toEqual({
    ...changed,
    section: 'changes'
  });
});

it('keeps the event when a deep link omits the optional time zone', async () => {
  const router = mount({ ...selection, ...exact, timeZone: undefined });
  fireEvent.click(screen.getByRole('tab', { name: 'services.overview' }));
  await screen.findByRole('tab', { name: 'services.overview', selected: true });
  fireEvent.click(screen.getByRole('tab', { name: 'services.changes.title' }));
  await screen.findByRole('tab', { name: 'services.changes.title', selected: true });
  expect(parseServicesQuery(new URLSearchParams(router.state.location.search))).toEqual({ ...selection, ...exact });
});
