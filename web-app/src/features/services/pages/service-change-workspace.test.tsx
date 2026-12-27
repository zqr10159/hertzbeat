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

import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChangeContext } from '../model/service-changes';
import { ServiceChangeWorkspace } from './service-change-workspace';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('../controller/use-delivery-settings', () => ({
  useDeliverySettings: () => ({ data: { locations: [], pipelines: [] } })
}));
vi.mock('../controller/use-service-insights', () => ({
  useChangeInsights: () => ({
    impact: { kind: 'empty' },
    result: { kind: 'empty' },
    logs: { kind: 'empty' },
    infrastructure: { kind: 'empty' }
  })
}));
vi.mock('./delivery-settings', () => ({ DeliverySettingsAction: () => null }));
afterEach(cleanup);
const identity = { serviceName: 'cart', serviceNamespace: 'shop', environment: 'prod' };
const query = {
  ...identity,
  section: 'changes',
  observed: true,
  anchor: 3000,
  start: 1000,
  end: 5000,
  timeZone: 'UTC'
} as const;
const event = {
  ...identity,
  eventId: '1',
  source: 'ci',
  version: '2.4.1',
  status: 'SUCCESS',
  time: 2200,
  rollback: false
} as const;
const data: ChangeContext = {
  identity,
  workspaceId: 'acme',
  state: 'ready',
  start: 1000,
  end: 5000,
  entityId: '12',
  events: [
    { ...event, version: '2.4.0', eventId: '2', time: 4100, rollback: true },
    event,
    { ...event, eventId: '3', time: 2100, status: 'FAILED' }
  ],
  versions: [{ version: event.version, firstSeen: 2300, lastSeen: 4000, signals: ['logs', 'traces'], revisions: [] }],
  requestGroups: [],
  deployments: [],
  candidates: [],
  monitors: [],
  trend: [],
  truncated: false,
  telemetry: 'ready'
};
const shortcut = 'services.changes.inspectCommit';
function view(select: (id: string) => void, deploymentEvent?: string, inspect?: 'commit') {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ServiceChangeWorkspace
          {...{ identity, select, data }}
          query={{ ...query, deploymentEvent, inspect }}
          LogIssues={props => <span>{JSON.stringify(props)}</span>}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
it('opens the version-filtered issue list directly and resets that filter for another release', () => {
  const select = vi.fn();
  const { rerender } = render(view(select));
  const jump = screen.getByRole('button', { name: shortcut });
  fireEvent.click(jump);
  const context = screen.getByText(/"inspectCommit":true/);
  expect(context).toHaveTextContent('"release":"2.4.1"');
  expect(context).toHaveTextContent('"environment":"prod"');
  expect(context).toHaveTextContent('"from":1000,"to":5000');
  expect(screen.getByRole('region', { name: 'services.changes.evidence' })).toHaveFocus();
  rerender(view(select, '["ci","3"]'));
  expect(screen.queryByRole('button', { name: shortcut })).toBeNull();
  expect(screen.queryByText(/"release":"2.4.1"/)).toBeNull();
  expect(screen.getByText('services.changes.attemptOnly')).toBeVisible();
  rerender(view(select));
  expect(screen.queryByText(/"inspectCommit":true/)).toBeNull();
});
it('focuses the selected metric evidence when entering a deployment from an alert', () => {
  const source = { ...query, deploymentEvent: '["ci","1"]', insightSource: 'infrastructure' } as const;
  const { rerender } = render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ServiceChangeWorkspace
          {...{ identity, data }}
          select={vi.fn()}
          query={source}
          RuntimeMetrics={props => <span>{props.source.deploymentEvent}</span>}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const evidence = screen.getByRole('region', { name: 'services.changes.evidence' });
  expect(evidence).toHaveFocus();
  expect(evidence).toHaveAttribute('data-inspect', 'true');
  expect(evidence).toHaveTextContent(source.deploymentEvent);
  expect(screen.getByRole('link', { name: 'services.openMetrics' })).toBeVisible();
  rerender(view(vi.fn(), source.deploymentEvent));
  expect(screen.getByRole('link', { name: 'services.openTraces' })).toBeVisible();
});
it('focuses the exact incident release from a commit link and clears inspection after changing the event', () => {
  const select = vi.fn();
  const { rerender } = render(view(select, '["ci","1"]', 'commit'));
  expect(screen.getByText(/"inspectCommit":true/)).toHaveTextContent('"release":"2.4.1"');
  const evidence = screen.getByRole('region', { name: 'services.changes.evidence' });
  const historical = screen.getByRole('region', { name: 'services.changes.rollbackReview' });
  expect(evidence).toHaveFocus();
  expect(evidence.querySelector('h3')).toHaveTextContent('2.4.1');
  expect(evidence.compareDocumentPosition(historical) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  rerender(view(select, '["ci","2"]'));
  expect(screen.queryByText(/"inspectCommit":true/)).toBeNull();
  rerender(view(select, '["ci","1"]'));
  expect(screen.queryByText(/"inspectCommit":true/)).toBeNull();
});

it('lets the operator return from a later rollback to the release active at the alert', () => {
  const select = vi.fn();
  render(view(select, '["ci","2"]'));
  expect(screen.getByRole('region', { name: 'services.changes.rollbackReview' })).toHaveTextContent(
    'services.changes.phase.unverified'
  );
  fireEvent.click(screen.getByRole('button', { name: 'services.changes.restoreAtAlert' }));
  expect(select).toHaveBeenCalledWith('["ci","1"]');
});
