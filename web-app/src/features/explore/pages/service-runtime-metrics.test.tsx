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
import { buildServicesPath } from '@/shared/navigation/services-path';
import { serviceReturnState } from '@/shared/navigation/service-return-state';
import { ServiceRuntimeMetrics } from './service-runtime-metrics';

const metric = 'jvm_memory_used_bytes';
vi.mock('../controller/use-runtime-metric-series', () => ({
  useRuntimeMetricInventory: () => ({
    data: {
      items: [
        { metricName: 'otel_sdk_log_created_total' },
        { metricName: metric },
        { metricName: 'jvm_gc_duration_seconds' },
        { metricName: 'http_server_request_duration_seconds' }
      ]
    }
  }),
  useRuntimeMetricSeries: () => ({ isPending: true })
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

it.each([
  ['changes', undefined, 'http_server_request_duration_seconds'],
  ['changes', metric, metric],
  ['changes', 'otel_sdk_log_created_total', 'otel_sdk_log_created_total'],
  [undefined, undefined, metric]
] as const)('selects the appropriate initial metric in %s with selection %s', (section, selected, expected) => {
  const scope = { serviceName: 'checkout', start: 1000, end: 2000, observed: true };
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <ServiceRuntimeMetrics
          query={{ ...scope, signal: 'metrics', timeRange: 'last-30m' }}
          source={{ ...scope, section }}
          selected={selected}
          select={vi.fn()}
          revision={0}
        />
      )
    }
  ]);
  render(<RouterProvider router={router} />);
  const url = new URL(screen.getByRole('link').getAttribute('href')!, window.location.origin);
  expect(url.searchParams.get('query')).toBe(expected);
  expect(url.searchParams.get('groupBy')?.split(',')[0]).toBe(section ? 'service_version' : 'service_instance_id');
});

it('restores the selected runtime metric and alert after opening Explore from a service overview', async () => {
  const query = { serviceName: 'orders', environment: 'prod', start: 1000, end: 2000, timeZone: 'UTC' };
  const source = { ...query, observed: true, anchor: 1050 };
  const { pathname, search } = new URL(buildServicesPath(source), 'https://hertzbeat.local');
  const origin = { kind: 'alert', alertId: 7, returnTo: '/alerts', start: 1000, end: 2000, timeZone: 'UTC' };
  const router = createMemoryRouter(
    [
      {
        path: pathname,
        element: (
          <ServiceRuntimeMetrics
            query={{ ...query, signal: 'metrics', timeRange: 'last-30m' }}
            source={source}
            selected={metric}
            select={vi.fn()}
            revision={0}
          />
        )
      },
      { path: '/explore', element: <output>metrics</output> }
    ],
    { initialEntries: [{ pathname, search, state: { serviceInvestigation: origin } }] }
  );
  render(<RouterProvider router={router} />);
  fireEvent.click(screen.getByRole('link'));
  await screen.findByText('metrics');
  const path = buildServicesPath({ ...source, runtimeMetric: metric });
  expect(new URLSearchParams(router.state.location.search).get('servicesReturnTo')).toBe(path);
  expect(serviceReturnState(path, router.state.location.state)).toMatchObject({ serviceInvestigation: origin });
});
