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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { AlertReleaseEvidence } from './alert-release-evidence';

vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session: { workspaceId: 'shop' } }) }));
vi.mock('@/core/http/api-message', async original => ({
  ...(await original<typeof import('@/core/http/api-message')>()),
  apiMessageGet: vi.fn()
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, options?: Record<string, unknown>) => [key, ...Object.values(options ?? {})].join(' ')
  })
}));

const identity = { serviceName: 'checkout', environment: 'seoul-dev', serviceNamespace: 'orders' };
const query = { ...identity, start: 2000, end: 5000, timeZone: 'UTC', observed: true, resolve: true, anchor: 3200 };
const repo = 'https://github.com/acme/shop';
const deploy = {
  ...identity,
  version: '2.4.1',
  status: 'SUCCESS',
  rollback: false,
  time: 2700,
  eventId: '2',
  source: 'ci',
  repositoryUrl: repo,
  commitSha: 'a'.repeat(40)
};
const versions = [
  {
    version: deploy.version,
    firstSeen: 2850,
    lastSeen: 3500,
    signals: ['traces', 'logs', 'metrics'],
    revisions: [{ repositoryUrl: repo, commitSha: deploy.commitSha, signals: ['traces', 'logs'] }]
  }
];
const evidence = {
  identity,
  start: 2000,
  end: 5000,
  workspaceId: 'shop',
  state: 'ready',
  entityId: '23',
  versions,
  requestGroups: [],
  deployments: [],
  trend: [],
  monitors: [],
  truncated: false,
  candidates: [],
  telemetry: 'ready',
  events: [{ ...deploy, eventId: '3', time: 4000, version: '2.4.0', rollback: true, commitSha: 'b'.repeat(40) }, deploy]
};
const settings = {
  revision: 'c'.repeat(64),
  locations: [{ repositoryUrl: repo, provider: 'github', id: 'web', paths: [] }],
  pipelines: [],
  suggestions: [],
  fingerprints: []
};
const error = {
  kind: 'ERROR_RATE',
  dimension: 'service.version',
  value: deploy.version,
  cohort: { requests: 73, errors: 24, meanLatencyMs: 80 },
  comparison: { requests: 107, errors: 0, meanLatencyMs: 10 },
  traceId: 'b'.repeat(32),
  spanId: 'a'.repeat(16),
  seenAt: 3100
};
const insights = { start: 2000, end: 5000, requests: 180, comparableGroups: 2, totalFindings: 1, findings: [error] };
const read = vi.mocked(apiMessageGet);
let client: QueryClient;
const origin = {
  owner: 'team-user',
  state: {
    serviceInvestigation: {
      kind: 'alert',
      alertId: 8,
      returnTo: '/alerts?status=firing',
      start: 2000,
      end: 5000,
      timeZone: 'UTC'
    }
  }
} as const;
function Destination() {
  const location = useLocation();
  return <output>{JSON.stringify(location.state)}</output>;
}
const changeWindow = vi.fn();
function view(q = query, errorVersion?: string, evidenceEnd = q.end, logTraceId?: string) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AlertReleaseEvidence
          query={q}
          origin={origin}
          onWindowChange={changeWindow}
          logTraceId={logTraceId}
          errorVersion={errorVersion}
          evidenceEnd={evidenceEnd}
        />
        <Destination />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  client = new QueryClient();
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.resetAllMocks();
});
const rollback = evidence.events[0]!;
function phase(remainingErrors: number) {
  const revision = { repositoryUrl: repo, commitSha: rollback.commitSha, signals: ['traces'] };
  return {
    ...evidence,
    start: 4001,
    previous: rollback,
    events: [],
    requestGroups: [
      {
        version: rollback.version,
        repositoryUrl: repo,
        commitSha: rollback.commitSha,
        requests: 15,
        errors: remainingErrors
      }
    ],
    versions: [
      { version: rollback.version, firstSeen: 4100, lastSeen: 4900, signals: ['traces'], revisions: [revision] }
    ],
    trend: [{ time: 4100, errors: remainingErrors, requests: 15 }]
  };
}
function setup(
  data: unknown,
  measurements: unknown = insights,
  after: unknown = phase(0),
  delivery: unknown = settings
) {
  read.mockImplementation(path => {
    if (path.includes('/context/changes?start=4001')) return Promise.resolve(after);
    if (path.includes('/context/changes?')) return Promise.resolve(data);
    if (path.endsWith('/23/code-locations')) return Promise.resolve(delivery);
    if (path.includes('/context/insights?')) return Promise.resolve(measurements);
    throw new Error('Unexpected read');
  });
}

it('plots real service samples against the alert and keeps the matching log trace as the only shortcut', async () => {
  const trend = [{ time: 3000, requests: 5, errors: 2 }];
  setup({ ...evidence, events: [deploy], trend });
  render(view(query, deploy.version, query.end, error.traceId));
  await screen.findByText('32.88%');
  const plot = screen.getByRole('region', { name: 'services.changes.timeline' });
  expect(plot).toHaveTextContent('services.changes.alert');
  expect(screen.getByRole('img', { name: /40%/u })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'serviceMap.context.openFailedTrace' })).toBeNull();
  expect(screen.getByRole('link', { name: 'services.changes.inspectCommit' })).toBeVisible();
  expect(screen.queryByText(/services.changes.rolledBackTo/u)).toBeNull();
});

it('opens the selected change alongside the alert and keeps the original trigger in the service link', async () => {
  const other = { ...deploy, version: '2.4.2', time: 4200, eventId: 'new', commitSha: 'f'.repeat(40) };
  setup({ ...evidence, events: [other, deploy], trend: [{ time: 3000, requests: 4, errors: 1 }] });
  render(view());
  const timeline = within(await screen.findByRole('region', { name: 'services.changes.timeline' }));
  const count = timeline.getByRole('button', { name: 'services.changes.count 2' });
  fireEvent.click(timeline.getByRole('button', { name: /^2\.4\.2 ·/u }));
  const dialog = within(await screen.findByRole('dialog'));
  const target = () =>
    new URL(
      dialog.getByRole('link', { name: 'services.changes.openDeployment' }).getAttribute('href')!,
      window.location.origin
    ).searchParams;
  expect(target().get('deploymentEvent')).toBe(JSON.stringify(['ci', 'new']));
  expect(target().get('anchor')).toBe('3200');
  expect(target().get('start')).toBe('2000');
  fireEvent.click(dialog.getByRole('button', { name: /services.changes.showRelease 2\.4\.1/u }));
  expect(target().get('deploymentEvent')).toBe(JSON.stringify(['ci', '2']));
  expect(count).toBeInTheDocument();
  expect(changeWindow).not.toHaveBeenCalled();
});

it('surfaces an earlier successful release even if there are no matching errors or intervening releases', async () => {
  const previous = { ...deploy, time: 1500 };
  setup(
    { ...evidence, events: [], previous, trend: [{ time: 3000, requests: 1, errors: 0 }] },
    { ...insights, totalFindings: 0, findings: [] }
  );
  render(view());
  const plot = within(await screen.findByRole('region', { name: 'services.changes.timeline' }));
  expect(plot.queryByRole('button', { name: /^2\.4\.1 ·/u })).toBeNull();
  expect(plot.getByText('services.changes.noChanges')).toBeVisible();
  expect(screen.getByText('services.changes.beforeWindow')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'services.changes.includeDeployment' }));
  expect(changeWindow).toHaveBeenCalledWith({ from: 1, to: 5000 });
});

it('opens a separate service window if a previous deployment would exceed the investigation limit', async () => {
  const previous = { ...deploy, time: 1_900_000 };
  const later = { start: 89_000_000, anchor: 89_100_000, end: 89_200_000 };
  setup(
    { ...evidence, start: later.start, end: later.end, versions: [], events: [], previous },
    { ...insights, start: later.start, end: later.end, totalFindings: 0, findings: [] }
  );
  render(view({ ...query, ...later }));
  const link = await screen.findByRole('link', { name: 'services.changes.openPeriod' });
  const url = new URL(link.getAttribute('href')!, window.location.origin);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    ...identity,
    start: '1000000',
    end: '2800000',
    timeZone: 'UTC',
    section: 'changes',
    deploymentEvent: JSON.stringify(['ci', '2'])
  });
  expect(url.searchParams.has('anchor')).toBe(false);
  expect(screen.queryByRole('button', { name: 'services.changes.includeDeployment' })).toBeNull();
  expect(changeWindow).not.toHaveBeenCalled();
});

it('opens every event in a dense cluster without stacking overlapping targets over the trigger', async () => {
  const other = { ...deploy, version: '2.4.2', eventId: 'alt' };
  const third = { ...deploy, version: '2.4.3', eventId: 'retry', status: 'FAILED' };
  setup({ ...evidence, events: [third, other, deploy] });
  render(view());
  const timeline = within(await screen.findByRole('region', { name: 'services.changes.timeline' }));
  const group = timeline.getByRole('button', { name: /^services.changes.count 3 ·/u });
  expect(group).toHaveTextContent('3');
  fireEvent.click(group);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getAllByRole('button', { name: /services.changes.showRelease/u })).toHaveLength(3);
  expect(dialog.queryByRole('link', { name: 'services.changes.openDeployment' })).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: /services.changes.showRelease 2\.4\.1/u }));
  expect(dialog.getByRole('link', { name: 'services.changes.openDeployment' })).toBeVisible();
});

it('keeps tied deployment events inspectable without assigning a release to the alert', async () => {
  const other = { ...deploy, version: '2.4.2', eventId: 'alt', commitSha: 'f'.repeat(40) };
  setup({ ...evidence, events: [other, deploy], truncated: true });
  render(view());
  const timeline = within(await screen.findByRole('region', { name: 'services.changes.timeline' }));
  const count = timeline.getByRole('button', { name: 'services.changes.count 2+' });
  expect(timeline.getByRole('button', { name: /^2\.4\.1 ·/u })).toHaveAttribute('aria-pressed', 'false');
  expect(timeline.getByRole('button', { name: /^2\.4\.2 ·/u })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('services.changes.preAlert')).toBeNull();
  fireEvent.click(count);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByRole('link', { name: 'services.changes.openDeployment' })).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: /services.changes.showRelease 2\.4\.2/u }));
  expect(dialog.getByRole('link', { name: 'services.changes.openDeployment' })).toBeVisible();
});

it('keeps the log-matched trace primary if the same version has a different failing example', async () => {
  setup({ ...evidence, events: [deploy] });
  render(view(query, deploy.version, query.end, 'd'.repeat(32)));
  await screen.findByText('32.88%');
  expect(screen.queryByRole('link', { name: 'serviceMap.context.openFailedTrace' })).toBeNull();
});

it('does not draw a full-window trend after recovery into an earlier alert or report an empty series as zero', async () => {
  setup({ ...evidence, trend: [{ time: 4500, requests: 5, errors: 5 }] }, { ...insights, end: 3999 });
  render(view(query, deploy.version, 3999));
  await screen.findByText('32.88%');
  expect(screen.queryByRole('region', { name: 'services.changes.timeline' })).toBeNull();
});

it('shows the pre-alert release, measured errors and one confirmed commit before the rollback, then clears the old scope', async () => {
  setup(evidence);
  const result = render(view());
  const commit = await screen.findByRole('link', { name: /aaaaaaaa/ });
  expect(commit).toHaveAttribute('href', repo + '/commit/' + deploy.commitSha);
  expect(commit).toHaveAttribute('rel', 'noopener noreferrer');
  expect(screen.getByRole('link', { name: /acme\/shop/ })).toHaveAttribute('href', repo);
  await screen.findByText('32.88%');
  expect(result.container).toHaveTextContent('24 / 73');
  expect(result.container).toHaveTextContent('2.4.1');
  expect(result.container).toHaveTextContent('seoul-dev');
  expect(await screen.findByText('0 / 15')).toBeVisible();
  expect(screen.getByText(/services.changes.rolledBackTo 2.4.0/)).toBeVisible();
  expect(read).toHaveBeenCalledTimes(4);
  const call = read.mock.calls.find(([path]) => path.includes('start=4001'))!;
  expect(call[0]).toContain('end=5000&serviceName=checkout&serviceNamespace=orders&environment=seoul-dev');
  expect(call[0]).not.toContain('resolve=');
  expect(read.mock.calls[0]?.[0]).toContain('resolve=true');
  result.rerender(view({ ...query, environment: 'test' }));
  expect(screen.queryByRole('link')).toBeNull();
  expect(result.container).not.toHaveTextContent('32.88%');
  expect(result.container).not.toHaveTextContent('0 / 15');
  await screen.findByText('services.changes.unavailable');
});
it('opens version metrics from an alert with the same deployment, exact scope and return context', async () => {
  setup(evidence);
  render(view());
  const link = await screen.findByRole('link', { name: 'services.changes.serviceMetrics' });
  const params = new URL(link.getAttribute('href')!, window.location.origin).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({
    ...identity,
    start: '2000',
    end: '5000',
    timeZone: 'UTC',
    anchor: '3200',
    observed: 'true',
    section: 'changes',
    deploymentEvent: '["ci","2"]',
    insightSource: 'infrastructure'
  });
  expect(params.has('inspect')).toBe(false);
  fireEvent.click(link);
  expect(screen.getByRole('status')).toHaveTextContent('/alerts?status=firing');
  expect(screen.getByRole('status')).toHaveTextContent('team-user');
});
it('omits the metrics shortcut when only another version has metrics', async () => {
  setup({
    ...evidence,
    versions: [
      { ...versions[0], signals: ['logs', 'traces'] },
      { version: '2.4.0', signals: ['metrics'], firstSeen: 4400, lastSeen: 4600, revisions: [] }
    ]
  });
  render(view());
  await screen.findByText('32.88%');
  expect(screen.queryByRole('link', { name: 'services.changes.serviceMetrics' })).toBeNull();
});
it('reports errors after the rollback and never infers recovery from its success', async () => {
  setup(evidence, insights, phase(3));
  render(view());
  expect(await screen.findByText('3 / 15')).toBeVisible();
  expect(screen.getByText('services.changes.rollbackErrors')).toBeVisible();
});
it('separates residual errors and links the exact failing request after a rollback back to this alert', async () => {
  const restored = phase(2);
  const sample = { traceId: '9'.repeat(32), spanId: 'c'.repeat(16), sampleTime: 4301 };
  setup(evidence, insights, {
    ...restored,
    requestGroups: [
      { ...restored.requestGroups[0], requests: 8, errors: 0 },
      { version: deploy.version, repositoryUrl: repo, commitSha: deploy.commitSha, requests: 4, errors: 2, sample },
      { requests: 3, errors: 0 }
    ],
    versions: [...restored.versions, { ...versions[0], firstSeen: 4100, lastSeen: 4400 }]
  });
  const result = render(view());
  const trace = await screen.findByRole('link', { name: /services.changes.traffic.openFailure.*2.4.1/ });
  expect(result.container).toHaveTextContent('services.changes.traffic.residual');
  expect(result.container).toHaveTextContent('services.changes.traffic.unknown');
  expect(result.container).toHaveTextContent('2 / 4');
  expect(result.container).toHaveTextContent('0 / 8');
  expect(result.container).toHaveTextContent('0 / 3');
  expect(result.container).not.toHaveTextContent('services.changes.traffic.noErrors');
  const target = new URL(trace.getAttribute('href')!, window.location.origin);
  expect(target.searchParams.get('traceId')).toBe(sample.traceId);
  expect(target.searchParams.get('spanId')).toBe(sample.spanId);
  expect(target.searchParams.get('servicesReturnTo')).toContain('anchor=3200');
  fireEvent.click(trace);
  expect(screen.getByRole('status')).toHaveTextContent('"alertId":8');
});
it('identifies unavailable rollback traffic without replacing a failed read with zero', async () => {
  setup(evidence, insights, null);
  const result = render(view());
  expect(await screen.findByText('services.changes.phase.unavailable')).toBeVisible();
  expect(result.container).not.toHaveTextContent('0 / 15');
});
it('opens the incident deployment and commit in one step with the original alert return context', async () => {
  setup(evidence);
  render(view());
  const link = await screen.findByRole('link', { name: 'services.changes.inspectCommit' });
  const params = new URL(link.getAttribute('href')!, window.location.origin).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({
    ...identity,
    start: '2000',
    end: '5000',
    timeZone: 'UTC',
    anchor: '3200',
    observed: 'true',
    section: 'changes',
    deploymentEvent: '["ci","2"]',
    inspect: 'commit'
  });
  expect(params.has('resolve')).toBe(false);
  fireEvent.click(link);
  expect(screen.getByRole('status')).toHaveTextContent('/alerts?status=firing');
  expect(screen.getByRole('status')).toHaveTextContent('team-user');
});

it('keeps a collection failure separate from 27 error-free requests with ordinary logs', async () => {
  const traffic = { time: 3100, requests: 27, errors: 0 };
  setup({ ...evidence, events: [deploy], trend: [traffic] }, { ...insights, findings: [], totalFindings: 0 });
  render(view());
  const block = await screen.findByText(/services.changes.windowRequests/);
  expect(block).toHaveTextContent('0 / 27');
  expect(screen.queryByRole('link', { name: 'services.changes.inspectCommit' })).toBeNull();
});
const sparse = {
  ...evidence,
  trend: [{ time: 3100, requests: 4, errors: 1 }],
  requestGroups: [
    {
      version: deploy.version,
      repositoryUrl: repo,
      commitSha: deploy.commitSha,
      requests: 1,
      errors: 1,
      sample: { traceId: error.traceId, spanId: error.spanId, sampleTime: error.seenAt }
    },
    { requests: 3, errors: 0 }
  ]
};
const noComparison = { ...insights, requests: 4, findings: [], comparableGroups: 0, totalFindings: 0 };
it('stops comparisons before recovery but keeps the original return window and the rollback check', async () => {
  setup(evidence, { ...insights, end: 3499 });
  render(view(query, undefined, 3499));
  const link = await screen.findByRole('link', { name: 'serviceMap.context.openFailedTrace' });
  const params = new URL(link.getAttribute('href')!, window.location.origin).searchParams;
  expect(params.get('end')).toBe('5000');
  expect(params.get('traceId')).toBe(error.traceId);
  expect(screen.getByText('32.88%')).toBeVisible();
  expect(screen.getByText('0 / 15')).toBeVisible();
  expect(read.mock.calls.some(([path]) => path.includes('/context/insights?start=2000&end=3499&'))).toBe(true);
});
it('never offers a later failure from a reused build as a sample for a resolved alert', async () => {
  const postRecovery = { ...sparse.requestGroups[0], sample: { ...sparse.requestGroups[0]!.sample, sampleTime: 3500 } };
  setup({ ...sparse, requestGroups: [postRecovery, sparse.requestGroups[1]] }, { ...noComparison, end: 3499 });
  const { container } = render(view(query, undefined, 3499));
  await screen.findByText('0 / 15');
  await screen.findByRole('link', { name: /aaaaaaaa/ });
  expect(screen.queryByRole('link', { name: 'serviceMap.context.openFailedTrace' })).toBeNull();
  expect(container).not.toHaveTextContent('1 / 1');
  expect(container).not.toHaveTextContent('1 / 4');
});
it('keeps a verified early sample without mixing in later requests on the same revision', async () => {
  const mixed = {
    ...sparse,
    trend: [...sparse.trend, { time: 3500, requests: 1, errors: 1 }],
    requestGroups: [{ ...sparse.requestGroups[0], requests: 2, errors: 2 }, sparse.requestGroups[1]]
  };
  setup(mixed, { ...noComparison, end: 3499 });
  const { container } = render(view(query, undefined, 3499));
  const link = await screen.findByRole('link', { name: 'serviceMap.context.openFailedTrace' });
  expect(link.getAttribute('href')).toContain(error.traceId);
  expect(container).not.toHaveTextContent('2 / 2');
  expect(container).not.toHaveTextContent('2 / 5');
});
it('opens a single observed failure on the pre-alert commit without requiring a statistical comparison', async () => {
  setup(sparse, noComparison);
  const { container } = render(view());
  const link = await screen.findByRole('link', { name: 'serviceMap.context.openFailedTrace' });
  const params = new URL(link.getAttribute('href')!, window.location.origin).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({
    traceId: error.traceId,
    spanId: error.spanId,
    start: '2000',
    end: '5000',
    timeZone: 'UTC'
  });
  expect(params.get('servicesReturnTo')).toContain('anchor=3200');
  expect(container).toHaveTextContent('services.changes.traffic.commitRequests 1 / 1');
  expect(container).not.toHaveTextContent('100%');
  expect(read).toHaveBeenCalledTimes(4);
  fireEvent.click(link);
  expect(screen.getByRole('status')).toHaveTextContent('/alerts?status=firing');
});
it.each([
  { ...sparse, trend: [{ time: 3100, requests: 5, errors: 1 }] },
  { ...sparse, truncated: true },
  { ...sparse, events: [{ ...deploy, time: error.seenAt }] },
  { ...sparse, events: [{ ...deploy, commitSha: 'e'.repeat(40) }] },
  {
    ...sparse,
    events: [deploy, { ...rollback, time: 3201 }],
    requestGroups: [
      { ...sparse.requestGroups[0], sample: { ...sparse.requestGroups[0]!.sample, sampleTime: 3250 } },
      sparse.requestGroups[1]
    ]
  }
])(
  'does not associate a failure from a disputed revision, cutover or different rollout with the selected run (%#)',
  async data => {
    setup(data, noComparison);
    const { container } = render(view());
    await screen.findByText(/services.changes.preAlert/);
    await waitFor(() => expect(container.querySelector('[aria-busy]')).toHaveAttribute('aria-busy', 'false'));
    expect(screen.queryByRole('link', { name: 'serviceMap.context.openFailedTrace' })).toBeNull();
    expect(container).not.toHaveTextContent('services.changes.traffic.commitRequests');
  }
);
it('allows a matched error log without a trace comparison and removes the shortcut for another version', async () => {
  setup({ ...evidence, events: [deploy] }, { ...insights, findings: [], totalFindings: 0 });
  const result = render(view(query, deploy.version));
  const name = 'services.changes.inspectCommit';
  expect(await screen.findByRole('link', { name })).toBeVisible();
  result.rerender(view(query, '2.4.0'));
  expect(screen.queryByRole('link', { name })).toBeNull();
  expect(screen.queryByText(/services.changes.windowRequests/)).toBeNull();
});
it('goes from the alert to the failed span and preserves the service and original alert', async () => {
  setup(evidence);
  render(view());
  const link = await screen.findByRole('link', { name: 'serviceMap.context.openFailedTrace' });
  const params = new URL(link.getAttribute('href')!, window.location.origin).searchParams;
  expect(params.get('traceId')).toBe(error.traceId);
  expect(params.get('spanId')).toBe(error.spanId);
  expect(params.get('servicesReturnTo')).toContain('anchor=3200');
  fireEvent.click(link);
  expect(screen.getByRole('status')).toHaveTextContent('/alerts?status=firing');
  expect(screen.getByRole('status')).toHaveTextContent('team-user');
});
it('does not claim one commit for a conflicting version and does not invent a 0% rate on insight failure', async () => {
  setup(
    { ...evidence, events: [...evidence.events, { ...deploy, time: 2100, eventId: '1', commitSha: 'e'.repeat(40) }] },
    null
  );
  const viewResult = render(view());
  await screen.findByText('services.changes.ambiguousRevision');
  expect(screen.queryByRole('link')).toBeNull();
  expect(viewResult.container).not.toHaveTextContent('0%');
});
it('keeps a verified CI run when a reused version cannot identify a single code revision', async () => {
  const pipeline = { id: 'ship', url: 'https://ci.example.org/job/shop' };
  const runUrl = pipeline.url + '/12';
  const event = { ...deploy, pipelineId: pipeline.id, runUrl };
  setup(
    { ...evidence, events: [event, { ...deploy, time: 2100, eventId: '1', commitSha: 'e'.repeat(40) }] },
    null,
    null,
    { ...settings, pipelines: [pipeline] }
  );
  render(view());
  await screen.findByText('services.changes.ambiguousRevision');
  expect(await screen.findByRole('link')).toHaveAttribute('href', runUrl);
  expect(screen.queryByText('aaaaaaaa')).toBeNull();
});
it('keeps the rollback and elevated error version distinct even if the alert fired late', async () => {
  setup(evidence);
  render(view({ ...query, anchor: 4200 }));
  expect(await screen.findByText('2.4.0')).toBeVisible();
  expect(await screen.findByText(/services.changes.windowFailure 2.4.1/)).toBeVisible();
  expect(screen.getByText('32.88%')).toBeVisible();
  expect(screen.getByRole('link', { name: /bbbbbbbb/ })).toHaveAttribute('href', repo + '/commit/' + 'b'.repeat(40));
});
it('can show elevated runtime errors without claiming a deployment when CI is absent', async () => {
  setup({ ...evidence, events: [] });
  render(view());
  await screen.findByText('services.changes.noDeployments');
  expect(await screen.findByText(/services.changes.windowFailure 2.4.1/)).toBeVisible();
  expect(screen.getByText('32.88%')).toBeVisible();
  expect(screen.queryByText('services.changes.preAlert')).toBeNull();
});
it('provides a selection prompt without fetching any repository for an ambiguous service', async () => {
  setup({
    ...evidence,
    state: 'ambiguous',
    identity: null,
    entityId: null,
    candidates: [identity, { ...identity, environment: 'test' }],
    versions: [],
    events: []
  });
  render(view());
  await screen.findByText('services.changes.chooseHint');
  expect(read).toHaveBeenCalledTimes(1);
});
it('does not silently select a co-timed deployment or show a post-alert version as the incumbent', async () => {
  setup({ ...evidence, events: [...evidence.events, { ...deploy, eventId: 'coincident' }] });
  const { container } = render(view());
  await waitFor(() => expect(container).toHaveTextContent('services.changes.chooseRelease'));
  expect(screen.queryByRole('link', { name: /aaaaaaaa|bbbbbbbb/ })).toBeNull();
  expect(container).not.toHaveTextContent('2.4.0');
});
