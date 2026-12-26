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

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ServiceMonitorEvidence } from './service-monitor-evidence';
import { loadMonitorInvestigation } from '../api/monitor-api';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../api/monitor-api', () => ({ loadMonitorInvestigation: vi.fn() }));
afterEach(cleanup);
const read = vi.mocked(loadMonitorInvestigation);
const props = { id: '55', name: 'checkout', entityId: '9', start: 10000, anchor: 22000, end: 37000, timeZone: 'UTC' };
function display(current: typeof props) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ServiceMonitorEvidence {...current} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
function response(entityId = 9) {
  read.mockImplementation((id, window) =>
    Promise.resolve({
      monitorId: id,
      window: { start: window.from, end: window.to },
      collection: {
        state: 'ready',
        source: 'greptime_collection_events',
        event: {
          observedAt: window.to - 500,
          durationMillis: 5,
          outcome: window.to === 22000 ? 'FAILURE' : 'SUCCESS',
          collectorId: 'main',
          target: 'localhost',
          metricSet: 'http',
          failureClass: window.to === 22000 ? 'COLLECTION' : 'NONE',
          phase: 'UNKNOWN',
          fieldCount: 1,
          rowCount: 1
        }
      },
      alerts: { state: 'ready', source: 'current_alerts', scope: 'current', activeCount: 1, previews: [] },
      binding: {
        state: 'ready',
        identity: {
          entityId,
          entityType: 'service',
          monitorId: id,
          serviceName: 'checkout',
          serviceNamespace: null,
          environment: 'prod',
          signals: ['traces']
        }
      }
    })
  );
}
it('keeps a pre-alert probe distinct from the last probe and counts live alerts only once', async () => {
  read.mockReset();
  response();
  display(props);
  await screen.findByText('monitorSignals.collection.outcomes.failure');
  expect(screen.getByText('monitorSignals.collection.outcomes.success')).toBeVisible();
  expect(screen.getByText(/services.linkedAlerts/)).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledWith(55, { from: 10000, to: 22000 }, expect.any(AbortSignal));
});
it('suppresses stale bindings and avoids duplicate reads at a window boundary', async () => {
  read.mockReset();
  response(17);
  display({ ...props, anchor: props.end });
  await waitFor(() => expect(screen.queryByText('services.state.loading')).toBeNull());
  expect(screen.queryByText('monitorSignals.collection.outcomes.success')).toBeNull();
  expect(screen.queryByText(/services.linkedAlerts/)).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});
it('does not request a monitor window which the endpoint would reject', () => {
  read.mockReset();
  display({ ...props, end: 100000000 });
  expect(screen.getByText('services.changes.monitorLimit')).toBeVisible();
  expect(read).not.toHaveBeenCalled();
});
