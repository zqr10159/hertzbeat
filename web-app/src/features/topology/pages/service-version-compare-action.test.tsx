/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import * as http from '@/core/http/api-message';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { buildServicesPath } from '@/shared/navigation/services-path';
import { presentation } from '../components/topology-canvas-test-fixtures';
import { ObservedServiceContext } from './observed-service-context';
import { ServiceVersionCompareAction } from '../index';

const scope = {
  serviceName: 'checkout',
  serviceNamespace: 'shop',
  environment: 'prod',
  start: 1772500860000,
  end: 1772500920000,
  timeZone: 'Asia/Seoul'
};
const source = {
  ...scope,
  observed: true,
  section: 'changes' as const,
  anchor: scope.start + 1,
  deploymentEvent: JSON.stringify(['ci', 'release-2'])
};
const props = {
  ...scope,
  returnPath: buildServicesPath(source),
  versions: ['v3', 'v2', 'v1'],
  selectedVersion: 'v2'
};
const baseline = { version: 'v1', requests: 20, errors: 2, latencyP95Ms: 90 };
const comparison = { version: 'v2', requests: 10, errors: 2, latencyP95Ms: 100.25 };
const sample = { name: 'Timeout', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), seenAt: scope.end };
const result = {
  totals: [comparison, baseline],
  traffic: [{ ...baseline, start: scope.start }],
  endpoints: [
    { ...baseline, name: '/pay' },
    { ...comparison, name: '/pay', latencyP95Ms: null }
  ],
  endpointTotal: 1,
  errorTypes: [{ ...sample, version: 'v2', requests: 2 }],
  errorTypeTotal: 1
};

beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);

function mount(view: ReactNode, path = props.returnPath) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
  return render(view, {
    wrapper: ({ children }) => (
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>
    )
  });
}

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Compare versions' }));
const cells = (name: string) =>
  within(screen.getByRole('rowheader', { name }).closest('tr')!)
    .getAllByRole('cell')
    .map(cell => cell.textContent);
const sampleLink = (version: string) =>
  screen.getByRole<HTMLAnchorElement>('link', { name: version + ' · ' + i18n.t('serviceMap.context.openFailedTrace') });

it('opens on the supplied successful baseline and uses each confirmed commit destination without another read', async () => {
  const read = vi.spyOn(http, 'apiMessageGet').mockResolvedValue(result);
  const repository = 'https://git.example.org/team/checkout';
  const left = 'abcd1234' + 'a'.repeat(32);
  const right = '0123abcd' + 'b'.repeat(56);
  const revisionFor = (version: string) => {
    const sha = version === 'v1' ? left : right;
    return { repository, commit: repository + '/-/commit/' + sha, sha };
  };
  const diffUrl = repository + '/-/compare/' + left + '...' + right;
  const diff = vi.fn(() => diffUrl);
  mount(
    <ServiceVersionCompareAction
      {...props}
      versions={['v2', 'canary', 'v1']}
      baselineVersion="v1"
      revisionFor={revisionFor}
      diff={diff}
    />
  );
  open();
  await screen.findByRole('region', { name: 'Version totals' });
  expect(read).toHaveBeenCalledOnce();
  expect(read.mock.calls[0]![0]).toContain('baselineVersion=v1&comparisonVersion=v2');
  expect(diff).toHaveBeenCalledWith('v1', 'v2');
  for (const [version, name] of [
    ['v1', 'Baseline version'],
    ['v2', 'Comparison version']
  ] as const) {
    const choice = within(screen.getByRole('group', { name }));
    const { commit, sha } = revisionFor(version);
    const link = choice.getByRole('link', { name: new RegExp(sha.slice(0, 8), 'u') });
    expect(link).toHaveTextContent('team/checkout');
    expect(link).not.toHaveTextContent(sha);
    expect(link).toHaveAttribute('href', commit);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('target', '_blank');
  }
  expect(screen.getByRole('link', { name: 'View Git diff' })).toHaveAttribute('href', diffUrl);
  expect(screen.queryByText(i18n.t('serviceMap.context.gitDiffUnavailable'))).toBeNull();
});

it('requests only the chosen pair in the exact service scope and links each sample back to Services', async () => {
  const read = vi.spyOn(http, 'apiMessageGet').mockResolvedValue(result);
  const diff = (before: string, after: string) => 'https://github.com/org/repo/compare/' + before + '...' + after;
  mount(<ServiceVersionCompareAction {...props} diff={diff} />);
  expect(read).not.toHaveBeenCalled();
  open();
  const totals = within(await screen.findByRole('region', { name: 'Version totals' }));
  expect(read).toHaveBeenCalledOnce();
  const request = new URL(read.mock.calls[0]![0], 'https://hertzbeat.local');
  expect(request.pathname).toBe('/api/entities/services/observations/context/comparison');
  expect(Object.fromEntries(request.searchParams)).toEqual({
    serviceName: scope.serviceName,
    serviceNamespace: scope.serviceNamespace,
    environment: scope.environment,
    start: String(scope.start),
    end: String(scope.end),
    baselineVersion: 'v1',
    comparisonVersion: 'v2'
  });
  expect(totals.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Measure', 'v1', 'v2', 'Change']);
  expect(cells('Observed requests')).toEqual(['20', '10', '-10']);
  expect(cells('Error requests')).toEqual(['2', '2', '0']);
  expect(cells('Error rate')).toEqual(['10%', '20%', '+10 pp']);
  expect(screen.getByRole('img', { name: i18n.t('serviceMap.context.errorRateIncreased') })).toBeInTheDocument();
  expect(cells('P95 latency')).toEqual(['90 ms', '100.25 ms', '+10.25 ms']);
  expect(cells('/pay')[2]).toBe('Requests -10 · Errors 0 · P95 —');
  const endpoint = within(screen.getByRole('region', { name: 'Endpoint comparison' }));
  expect(endpoint.getByText('Requests -10')).toBeInTheDocument();
  expect(endpoint.getByText('P95 90 ms')).toBeInTheDocument();
  expect(cells('Timeout')[2]).toBe('—');
  const link = screen.getByRole<HTMLAnchorElement>('link', { name: 'View Git diff' });
  expect(link.href).toBe(diff('v1', 'v2'));
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const trace = sampleLink('v2');
  const target = new URL(trace.href);
  expect(target.pathname).toBe('/explore');
  expect(props.returnPath).toContain('section=changes');
  expect(props.returnPath).toContain('deploymentEvent=');
  expect(Object.fromEntries(target.searchParams)).toMatchObject({
    signal: 'traces',
    traceId: sample.traceId,
    spanId: sample.spanId,
    start: String(scope.start),
    end: String(scope.end + 1),
    timeZone: scope.timeZone,
    servicesReturnTo: props.returnPath
  });
  expect(target.searchParams.has('returnTo')).toBe(false);
});

it('swaps both sides, clears stale results while loading and updates the diff for the active pair', async () => {
  let finish!: (value: typeof result) => void;
  const read = vi
    .spyOn(http, 'apiMessageGet')
    .mockResolvedValueOnce(result)
    .mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      })
    );
  const reverse = 'https://git.example.org/org/repo/-/compare/v2...v1';
  const diff = (from: string, to: string) => (from === 'v2' && to === 'v1' ? reverse : 'javascript:void(0)');
  const repository = 'https://git.example.org/org/repo';
  const sha = 'f'.repeat(40);
  const revision = { repository, sha, commit: repository + '/-/commit/' + sha };
  const revisionFor = (version: string) => (version === 'v2' ? revision : undefined);
  const view = mount(<ServiceVersionCompareAction {...props} diff={diff} revisionFor={revisionFor} />);
  open();
  await screen.findByRole('region', { name: 'Version totals' });
  expect(screen.queryByRole('link', { name: 'View Git diff' })).toBeNull();
  expect(screen.getByText(i18n.t('serviceMap.context.gitDiffUnavailable'))).toBeVisible();
  const commitIn = (name: string) => within(screen.getByRole('group', { name })).queryByRole('link');
  expect(commitIn('Baseline version')).toBeNull();
  expect(commitIn('Comparison version')).toHaveAttribute('href', revision.commit);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Baseline version' }));
  fireEvent.click(await screen.findByRole('option', { name: 'v2' }));
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(i18n.t('services.state.loading'));
  expect(commitIn('Baseline version')).toHaveAttribute('href', revision.commit);
  expect(commitIn('Comparison version')).toBeNull();
  expect(read.mock.lastCall?.[0]).toContain('baselineVersion=v2&comparisonVersion=v1');
  finish(result);
  await screen.findByRole('region', { name: 'Version totals' });
  expect(cells('Error rate')).toEqual(['20%', '10%', '-10 pp']);
  expect(screen.queryByRole('img', { name: i18n.t('serviceMap.context.errorRateIncreased') })).toBeNull();
  expect(screen.getByRole('link', { name: 'View Git diff' })).toHaveAttribute('href', reverse);
  view.rerender(<ServiceVersionCompareAction {...props} environment="staging" />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
});

function TraceVisit() {
  const navigate = useNavigate();
  return <button onClick={() => void navigate(-1)}>Back</button>;
}

it('opens the exact error sample for each version and restores the comparison on browser Back', async () => {
  const other = { ...sample, traceId: 'c'.repeat(32), spanId: 'd'.repeat(16), seenAt: scope.start };
  vi.spyOn(http, 'apiMessageGet').mockResolvedValue({
    ...result,
    errorTypes: [...result.errorTypes, { ...other, version: 'v1', requests: 1 }]
  });
  mount(
    <Routes>
      <Route path={applicationRoutePaths.services} element={<ServiceVersionCompareAction {...props} />} />
      <Route path={applicationRoutePaths.explore} element={<TraceVisit />} />
    </Routes>
  );
  open();
  for (const [version, row] of [
    ['v1', other],
    ['v2', sample]
  ] as const) {
    await screen.findByRole('region', { name: 'Version totals' });
    expect(cells('Timeout')[2]).toBe('+1');
    const link = sampleLink(version);
    expect(Object.fromEntries(new URL(link.href).searchParams)).toMatchObject({
      traceId: row.traceId,
      spanId: row.spanId,
      servicesReturnTo: props.returnPath
    });
    fireEvent.click(link);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
  }
  await screen.findByRole('region', { name: 'Version totals' });
  expect(cells('Observed requests')).toEqual(['20', '10', '-10']);
});

it('requires two distinct valid observations and leaves missing deltas unmeasured', async () => {
  const read = vi
    .spyOn(http, 'apiMessageGet')
    .mockResolvedValue({ ...result, totals: [comparison], endpoints: [], endpointTotal: 0 });
  const view = mount(<ServiceVersionCompareAction {...props} versions={['v1', 'v1', ' ', 'a\nb']} />);
  expect(screen.getByRole('button', { name: 'Compare versions' })).toBeDisabled();
  expect(read).not.toHaveBeenCalled();
  view.rerender(<ServiceVersionCompareAction {...props} />);
  open();
  await screen.findByRole('region', { name: 'Version totals' });
  expect(cells('Observed requests')).toEqual(['—', '10', '—']);
  expect(cells('Error rate')).toEqual(['—', '20%', '—']);
  expect(screen.queryByRole('img', { name: i18n.t('serviceMap.context.errorRateIncreased') })).toBeNull();
  expect(screen.queryByRole('link', { name: 'View Git diff' })).toBeNull();
});

it('distinguishes service read failures from empty results and retries the same unqualified identity', async () => {
  const read = vi
    .spyOn(http, 'apiMessageGet')
    .mockRejectedValueOnce(new http.ApiMessageError('unavailable', { status: 503 }))
    .mockResolvedValueOnce({
      totals: [],
      traffic: [],
      endpoints: [],
      errorTypes: [],
      endpointTotal: 0,
      errorTypeTotal: 0
    });
  mount(<ServiceVersionCompareAction {...props} serviceNamespace={undefined} environment={undefined} />);
  open();
  await screen.findByText(i18n.t('services.state.unavailable'));
  expect(screen.queryByRole('table')).toBeNull();
  const request = read.mock.calls[0]![0];
  expect(request).not.toMatch(/serviceNamespace|environment/u);
  fireEvent.click(screen.getByRole('button', { name: i18n.t('common.retry') }));
  await screen.findByText(i18n.t('serviceMap.noSamples'));
  expect(read.mock.lastCall?.[0]).toBe(request);
  expect(screen.queryByRole('button', { name: i18n.t('common.retry') })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('preserves the map columns, selected node, exact time window and trace return protocol', async () => {
  const read = vi
    .spyOn(http, 'apiMessageGet')
    .mockResolvedValueOnce({
      settings: { revision: null, targetBasisPoints: null, windowDays: null, componentId: null },
      componentName: null,
      deployments: [],
      monitoring: null,
      failures: [],
      incidents: [],
      objectiveRequests: null,
      versions: ['v2', 'v1'].map(version => ({ version, firstSeen: scope.start, lastSeen: scope.end }))
    })
    .mockResolvedValue(result);
  const window = { from: scope.start, to: scope.end };
  const path =
    '/topology?sourceKind=otlp-trace-call&depth=1&nodeId=node-a&timeZone=UTC&start=' +
    scope.start +
    '&end=' +
    scope.end;
  mount(
    <ObservedServiceContext source={presentation('map').graph.nodes[0]!} window={window} zone="UTC" edit={vi.fn()}>
      {null}
    </ObservedServiceContext>,
    path
  );
  fireEvent.click(await screen.findByText(i18n.t('serviceMap.context.versions')));
  open();
  const totals = within(await screen.findByRole('region', { name: 'Version totals' }));
  expect(totals.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Measure', 'v1', 'v2']);
  expect(screen.queryByText(i18n.t('serviceMap.context.gitDiffUnavailable'))).toBeNull();
  expect(screen.queryByRole('img', { name: i18n.t('serviceMap.context.errorRateIncreased') })).toBeNull();
  expect(read.mock.lastCall?.[0]).toContain('baselineVersion=v1&comparisonVersion=v2');
  const params = new URL(
    screen.getByRole<HTMLAnchorElement>('link', { name: i18n.t('explore.perses.openTraceAction') }).href
  ).searchParams;
  expect(params.has('servicesReturnTo')).toBe(false);
  const origin = new URL(params.get('returnTo')!, 'https://hertzbeat.local');
  expect(origin.pathname).toBe('/topology');
  expect(Object.fromEntries(origin.searchParams)).toMatchObject({
    nodeId: 'node-a',
    start: String(scope.start),
    end: String(scope.end),
    timeZone: 'UTC'
  });
});
