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
import { canonicalServicesReturnPath, parseServicesQuery } from '@/shared/navigation/services-path';
import { catalogStateSchema } from '@/shared/navigation/use-catalog-location';
import { observedServiceOrigin } from '../../services/model/services-navigation';
import { ServiceContextSection } from './service-context';
import { presentation } from './topology-canvas-test-fixtures';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('@/features/explore', () => ({ buildExplorePath: vi.fn() }));
afterEach(cleanup);

function mount(window = { from: 1000, to: 2000 }, name = 'checkout / web') {
  const source = {
    ...presentation('checkout').graph.nodes[0]!,
    entityName: 'registered-checkout',
    observation: {
      name,
      namespace: 'shop',
      environment: 'prod',
      profile: { technology: null, team: null, application: null, health: null, healthSource: null, evaluatedAt: null }
    }
  };
  const data = {
    settings: { revision: 1, targetBasisPoints: null, windowDays: null, componentId: null },
    componentName: null,
    deployments: [],
    versions: [],
    monitoring: null,
    objectiveRequests: null,
    incidents: [],
    failures: []
  };
  const router = createMemoryRouter(
    [
      {
        path: '/topology',
        element: <ServiceContextSection scope={{ source, window, zone: 'Asia/Seoul' }} data={data} edit={vi.fn()} />
      },
      { path: '/observability/services', element: <output>changes</output> }
    ],
    {
      initialEntries: ['/topology?sourceKind=otlp-trace-call&search=checkout&groupBy=team&nodeId=node-a&token=drop']
    }
  );
  render(<RouterProvider router={router} />);
  return router;
}

it('opens changes without requiring OTLP deployments and retains the selected node and map filters', async () => {
  const router = mount();
  const link = screen.getByRole('link', { name: 'services.openChanges' });
  expect(link.closest('details')).toBeNull();
  fireEvent.click(link);
  await screen.findByText('changes');
  const { pathname, search, state } = router.state.location;
  expect(state).toHaveProperty('serviceVisit.scope');
  expect(canonicalServicesReturnPath(pathname + search)).toBe(pathname + search);
  const query = parseServicesQuery(new URLSearchParams(search));
  expect(query).toEqual({
    section: 'changes',
    observed: true,
    serviceName: 'checkout / web',
    serviceNamespace: 'shop',
    environment: 'prod',
    start: 1000,
    end: 2000,
    timeZone: 'Asia/Seoul'
  });
  const origin = observedServiceOrigin(query, catalogStateSchema.parse(state));
  const map = new URL(origin!.path, 'https://hertzbeat.local');
  expect(map.pathname).toBe('/topology');
  expect(Object.fromEntries(map.searchParams)).toMatchObject({
    sourceKind: 'otlp-trace-call',
    nodeId: 'node-a',
    search: 'checkout',
    groupBy: 'team',
    start: '1000',
    end: '2000',
    timeZone: 'Asia/Seoul'
  });
  expect(JSON.stringify(state)).not.toContain('drop');
});

it('does not silently narrow a map window longer than a day', () => {
  mount({ from: 1000, to: 86_401_001 });
  expect(screen.queryByRole('link', { name: 'services.openChanges' })).toBeNull();
});

it('does not offer changes for a service name outside the service changes contract', () => {
  mount(undefined, 'x'.repeat(129));
  expect(screen.queryByRole('link', { name: 'services.openChanges' })).toBeNull();
});
