/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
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

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { installBackendContract } from './production-browser-support';
import { routeMetricInventory } from './production-metric-chart-fixture';
import { signalBody } from './visual-signal-fixtures';

const base = '/api/entities/services/observations/';
const identity = { serviceName: 'checkout', serviceNamespace: 'commerce', environment: 'canary' };
const start = 1_772_500_860_000;
const minute = (offset: number) => start + offset * 60_000;
const end = minute(20);
const anchor = minute(12);
const range = { start: String(start), end: String(end) };
const scope = { ...identity, ...range };
const investigation = {
  observed: 'true',
  section: 'changes',
  ...range,
  timeZone: 'Asia/Seoul',
  anchor: String(anchor)
};
const url = '/observability/services?' + new URLSearchParams({ ...investigation, ...identity }).toString();
const repositoryUrl = 'https://git.example.org/shop/checkout';
const suggestion = 'https://git.example.org/shop/new-checkout';
const pipeline = { id: 'release', url: 'https://ci.example.org/jobs/checkout' };
const settings = {
  revision: 'a'.repeat(64),
  locations: [{ id: 'checkout', provider: 'github', repositoryUrl, paths: [] }],
  pipelines: [pipeline],
  suggestions: [{ repositoryUrl: suggestion, paths: [] }],
  fingerprints: []
};

function release(version: string, at: number, hash: string) {
  return {
    ...identity,
    eventId: 'build-' + at,
    source: 'ci',
    time: minute(at),
    version,
    status: 'SUCCESS',
    rollback: false,
    repositoryUrl,
    commitSha: hash.repeat(40),
    pullRequest: String(at),
    pipelineId: pipeline.id,
    runUrl: pipeline.url + '/' + at
  };
}

const baseline = release('2.0', 2, 'a');
const deployed = release('2.1', 6, 'b');
const failed = { ...release('2.1.1', 9, 'c'), status: 'FAILED' };
const latest = { ...release('2.2', 16, 'd'), repositoryUrl: suggestion, runUrl: pipeline.url + '-other/16' };
const empty = {
  workspaceId: 'default',
  start,
  end,
  candidates: [],
  events: [],
  requestGroups: [],
  deployments: [],
  versions: [],
  trend: [],
  telemetry: 'unavailable',
  truncated: false,
  monitors: []
};
const history = {
  ...empty,
  state: 'ready',
  entityId: '18',
  identity,
  events: [latest, failed, deployed, baseline]
};
const observations = [
  { version: '2.0', time: minute(3), requests: 20, errors: 2, latencyP95Ms: 100 },
  { version: '2.1', time: minute(7), requests: 10, errors: 2, latencyP95Ms: 225 },
  { version: '2.2', time: minute(17), requests: 12, errors: 0, latencyP95Ms: 95 }
];
type RuntimeRevision = { repositoryUrl: string; commitSha: string; signals: string[] };
const ready = {
  ...history,
  telemetry: 'ready',
  versions: observations
    .map(({ version, time }) => ({
      version,
      firstSeen: time,
      lastSeen: time + 1000,
      signals: ['traces'],
      revisions: [] as RuntimeRevision[]
    }))
    .reverse(),
  trend: observations.map(({ time, requests, errors, latencyP95Ms }) => ({ time, requests, errors, latencyP95Ms }))
};
const sample = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) };

function comparison(params: URLSearchParams) {
  const pair = [params.get('baselineVersion'), params.get('comparisonVersion')];
  const rows = observations.filter(row => pair.includes(row.version));
  const totals = rows.map(({ version, requests, errors, latencyP95Ms }) => ({
    version,
    requests,
    errors,
    latencyP95Ms
  }));
  const errorTypes = pair.includes('2.1')
    ? [{ ...sample, version: '2.1', name: 'Timeout', requests: 2, seenAt: minute(7) }]
    : [];
  return {
    totals,
    traffic: rows.map(({ version, time, requests, errors }) => ({ version, start: time, requests, errors })),
    endpoints: totals.map(row => ({ ...row, name: 'POST /checkout/payments/confirm' })),
    endpointTotal: 1,
    errorTypeTotal: errorTypes.length,
    errorTypes
  };
}

async function installChanges(page: Page, context: typeof ready | typeof history = ready, mixed = false) {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  await page.route('**/observations/context/changes?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const data = params.get('start') === range.start ? context : phaseResponse(context, params, mixed);
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.route('**/observations/context/comparison?*', route => {
    const data = comparison(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: { code: 0, data, msg: null } });
  });
  const insights = { start, end, totalFindings: 0, findings: [] };
  const noData = { ...insights, status: 'NO_DATA' };
  const requests = context.trend.reduce((total, row) => total + row.requests, 0);
  const responses = new Map<string, unknown>([
    ['/api/entities/18/code-locations', settings],

    [base + 'context/insights', { ...insights, comparableGroups: 0, requests }],
    [base + 'context/log-insights', { ...noData, comparableGroups: 0, logs: 0, classifiedLogs: 0, errors: null }],
    [base + 'context/infrastructure-insights', { ...noData, observedContainers: 0, observations: 0 }],
    [
      base + 'directory',
      {
        state: 'ready',
        window: { start, end },
        candidateLimit: null,
        totalElements: 0,
        pageIndex: 0,
        pageSize: 10,
        sort: 'errorCount',
        order: 'desc',
        population: 'observed_server_spans',
        source: 'greptime_native_otlp',
        resolutionSeconds: 0,
        content: []
      }
    ]
  ]);
  await page.route(
    endpoint => responses.has(endpoint.pathname),
    route =>
      route.fulfill({ json: { code: 0, data: responses.get(new URL(route.request().url()).pathname), msg: null } })
  );
}

const details = (page: Page) => page.getByRole('region', { name: 'Deployment details' });
const timeline = (page: Page) => page.getByRole('region', { name: 'Change timeline' });
const deployments = (page: Page) => page.getByRole('region', { name: 'Deployment history' });
const compare = (page: Page) => page.getByRole('button', { name: 'Compare versions' });
const drawer = (page: Page) => page.getByRole('dialog', { name: /Compare versions/u });

for (const theme of ['dark', 'default']) {
  test('release history and comparison remain accessible in the ' + theme + ' theme', async ({ page }) => {
    await page.addInitScript(mode => localStorage.setItem('hertzbeat.theme', mode), theme);
    await installChanges(page);
    await page.goto(url);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.1');
    await checkAccessibility(page);
    await compare(page).click();
    await expect(drawer(page).getByText('Timeout')).toBeVisible();
    // WebKit can report a finished transition while the comparison is still fading in.
    await expect(page.locator('.ant-drawer-content-wrapper').filter({ has: drawer(page) })).toHaveCSS('opacity', '1');
    await checkAccessibility(page);
  });
}

async function checkAccessibility(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
}

test('keyboard tab navigation retains the deployment, alert anchor and exact investigation window', async ({
  page
}) => {
  await installChanges(page);
  const changes = page.getByRole('tab', { name: 'Releases & changes' });
  const overview = page.getByRole('tab', { name: 'Service overview' });
  const initial = page.waitForRequest('**/context/changes?*');
  await page.goto(url);
  expect(Object.fromEntries(new URL((await initial).url()).searchParams)).toEqual(scope);
  await expect(changes).toHaveAttribute('aria-selected', 'true');
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.1');
  await changes.press('ArrowLeft');
  await expect(overview).toBeFocused();
  const directory = page.waitForRequest('**/observations/directory?*');
  await page.keyboard.press('Enter');
  expect(Object.fromEntries(new URL((await directory).url()).searchParams)).toEqual(scope);
  await expect(overview).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('This page has no services')).toBeVisible();
  await overview.press('ArrowRight');
  await expect(changes).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(details(page)).toContainText('Version observed in this window');
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({ ...identity, ...investigation });
});

test('a timeline selection updates history and compares observations without a diff for unconfirmed code', async ({
  page
}) => {
  await installChanges(page);
  await page.goto(url);
  const summary = details(page);
  await expect(summary.getByRole('link', { name: 'release #6', exact: true })).toHaveAttribute(
    'href',
    pipeline.url + '/6'
  );
  await expect(summary.getByRole('link', { name: 'Code review #6', exact: true })).toHaveAttribute(
    'href',
    repositoryUrl + '/pull/6'
  );
  await timeline(page)
    .getByRole('button', { name: /^2\.2 ·/u })
    .press('Space');
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.2');
  await expect(summary).toContainText('Link not confirmed');
  await compare(page).press('Enter');
  const dialog = drawer(page);
  const totals = dialog.getByRole('region', { name: 'Version totals' });
  await expect(totals.getByRole('columnheader')).toHaveText(['Measure', '2.1', '2.2', 'Change']);
  await expect(totals.getByRole('row', { name: /Error rate/u }).getByRole('cell')).toHaveText(['20%', '0%', '-20 pp']);
  await expect(dialog.getByRole('link', { name: 'View Git diff' })).toHaveCount(0);
});

test('a history selection scopes the comparison, Git diff and trace sample return path', async ({ page }) => {
  await installChanges(page);
  await page.goto(url + '&deploymentEvent=' + encodeURIComponent(JSON.stringify([latest.source, latest.eventId])));
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.2');
  await deployments(page)
    .getByRole('button', { name: /^Inspect 2\.1 deployed/u })
    .press('Enter');
  await expect(timeline(page).getByRole('button', { pressed: true })).toHaveAccessibleName(/^2\.1 ·/u);
  const selection = {
    ...investigation,
    ...identity,
    deploymentEvent: JSON.stringify([deployed.source, deployed.eventId])
  };
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(selection);
  const request = page.waitForRequest('**/context/comparison?*');
  await compare(page).press('Enter');
  expect(Object.fromEntries(new URL((await request).url()).searchParams)).toEqual({
    ...scope,
    baselineVersion: '2.0',
    comparisonVersion: '2.1'
  });
  const dialog = drawer(page);
  const totals = dialog.getByRole('region', { name: 'Version totals' });
  await expect(totals.getByRole('columnheader')).toHaveText(['Measure', '2.0', '2.1', 'Change']);
  await expect(totals.getByRole('row', { name: /Error rate/u }).getByRole('cell')).toHaveText(['10%', '20%', '+10 pp']);
  await expect(dialog.getByRole('link', { name: 'View Git diff' })).toHaveAttribute(
    'href',
    repositoryUrl + '/compare/' + baseline.commitSha + '..' + deployed.commitSha
  );
  await expect(dialog.getByRole('link', { name: /aaaaaaaa/u })).toHaveAttribute(
    'href',
    repositoryUrl + '/commit/' + baseline.commitSha
  );
  await expect(dialog.getByRole('link', { name: /bbbbbbbb/u })).toHaveAttribute(
    'href',
    repositoryUrl + '/commit/' + deployed.commitSha
  );
  const sampleLink = dialog.getByRole('link', { name: '2.1 · Open trace for failed request' });
  const target = new URL((await sampleLink.getAttribute('href'))!, page.url());
  expect(target.pathname).toBe('/explore');
  expect(Object.fromEntries(target.searchParams)).toMatchObject({
    ...sample,
    ...range,
    timeZone: investigation.timeZone
  });
  const back = new URL(target.searchParams.get('servicesReturnTo')!, page.url());
  expect(back.pathname).toBe('/observability/services');
  expect(Object.fromEntries(back.searchParams)).toMatchObject(selection);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.1');
});

test('a rollback compares both deployed trees in reverse order in the release and version views', async ({ page }) => {
  const rollback = { ...release(baseline.version, 11, 'a'), rollback: true };
  await installChanges(page, { ...ready, events: [rollback, failed, deployed, baseline] });
  await page.goto(url);
  const reverse = repositoryUrl + '/compare/' + deployed.commitSha + '..' + baseline.commitSha;
  await expect(details(page).getByRole('link', { name: 'View Git diff' })).toHaveAttribute('href', reverse);
  await compare(page).press('Enter');
  const dialog = drawer(page);
  const totals = dialog.getByRole('region', { name: 'Version totals' });
  await expect(totals.getByRole('columnheader')).toHaveText(['Measure', '2.1', '2.0', 'Change']);
  await expect(dialog.getByRole('link', { name: 'View Git diff' })).toHaveAttribute('href', reverse);
});

function phaseResponse(context: typeof ready | typeof history, params: URLSearchParams, mixed: boolean) {
  const stages = context.events.filter(event => event.status === 'SUCCESS').reverse();
  const index = stages.findIndex(event => event.time + 1 === Number(params.get('start')));
  const previous = stages[index];
  const to = stages[index + 1]?.time;
  const stop = to ? to - 1 : end;
  expect(Object.fromEntries(params)).toEqual({ ...identity, start: String(previous.time + 1), end: String(stop) });
  const point = ready.trend.find(item => item.time > previous.time && item.time <= stop)!;
  const signals = ['traces'];
  const { version, repositoryUrl, commitSha } = previous;
  const after = mixed && previous.rollback;
  const requestGroups = after
    ? [
        { version, repositoryUrl, commitSha, requests: 7, errors: 0 },
        {
          version,
          repositoryUrl,
          commitSha: deployed.commitSha,
          requests: 3,
          errors: 2,
          sample: { ...sample, sampleTime: point.time }
        },
        { requests: 2, errors: 0 }
      ]
    : [{ version, repositoryUrl, commitSha, requests: point.requests, errors: point.errors }];
  const revisions = [{ repositoryUrl, commitSha, signals }];
  if (after) revisions.push({ repositoryUrl, commitSha: deployed.commitSha, signals });
  return {
    ...ready,
    start: previous.time + 1,
    end: stop,
    events: [],
    previous,
    trend: [after ? { ...point, errors: 2 } : point],
    requestGroups,
    versions: [{ firstSeen: point.time, lastSeen: point.time, version, signals, revisions }]
  };
}

async function installRollback(page: Page, mixed = false) {
  const original = { ...baseline, artifact: 'sha256:' + 'a'.repeat(64) };
  const restored = { ...release(baseline.version, 16, 'a'), rollback: true, artifact: original.artifact };
  const current = mixed ? { ...deployed, version: baseline.version } : deployed;
  await installChanges(page, { ...ready, events: [restored, failed, current, original] }, mixed);
}

test('compares the previous and current deployment until the next success even before a rollback', async ({ page }) => {
  await installChanges(page);
  await page.goto(url);
  const review = page.getByRole('region', { name: 'Before and after deployment' });
  const stages = review.getByRole('listitem');
  await expect(stages).toHaveCount(2);
  await expect(stages.first()).toContainText('2 / 20');
  await expect(stages.last()).toContainText('2 / 10');
  await expect(stages.last()).toHaveAttribute('aria-current', 'true');
  await expect(stages.last().getByRole('link')).toHaveAttribute('href', pipeline.url + '/6');
  await expect(review).not.toContainText('After rollback');
});

test('a reused version separates residual failure, target and unknown traffic with a direct trace return', async ({
  page
}) => {
  await installRollback(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const review = page.getByRole('region', { name: 'Rollback verification' });
  const after = review.getByRole('listitem').last();
  for (const text of [
    'Mixed request sources',
    '2 / 12',
    'Previous deployment',
    '2 / 3',
    'Target deployment',
    '0 / 7',
    'Unattributed',
    '0 / 2'
  ])
    await expect(after).toContainText(text);
  await expect(after.getByRole('link', { name: 'bbbbbbbb', exact: true })).toHaveAttribute(
    'href',
    repositoryUrl + '/commit/' + deployed.commitSha
  );
  await expect(after).not.toContainText('with no errors');
  const failure = after.getByRole('link', { name: 'Open failed trace · 2.0 · bbbbbbbb' });
  const target = new URL((await failure.getAttribute('href'))!, page.url());
  expect(target.pathname).toBe('/explore');
  expect(Object.fromEntries(target.searchParams)).toMatchObject({
    ...sample,
    signal: 'traces',
    ...range,
    timeZone: investigation.timeZone
  });
  const back = new URL(target.searchParams.get('servicesReturnTo')!, page.url());
  expect(back.pathname).toBe('/observability/services');
  expect(Object.fromEntries(back.searchParams)).toMatchObject({ ...identity, ...investigation });
  await expectFitsHorizontally(review);
  await checkAccessibility(page);
});

test('compares actual traffic in three cutover windows without combining the two runs of the original version', async ({
  page
}) => {
  await installRollback(page);
  await page.goto(url);
  const panel = page.getByRole('region', { name: 'Rollback verification' });
  await expect(panel).toContainText('Rollback digest matches baseline');
  const stages = panel.getByRole('listitem');
  await expect(stages).toHaveCount(3);
  await expect(stages.nth(0)).toContainText('2 / 20');
  await expect(stages.nth(1)).toContainText('2 / 10');
  await expect(stages.nth(2)).toContainText('0 / 12');
  await expect(stages.nth(2).getByRole('link')).toHaveAttribute('href', pipeline.url + '/16');
  await checkAccessibility(page);
  await panel.getByRole('button', { name: 'Inspect After rollback · 2.0' }).press('Enter');
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.0');
  await expect(stages.nth(2)).toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: 'Back to deployment at alert time' }).click();
  await expect(stages.nth(1)).toHaveAttribute('aria-current', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectFitsHorizontally(panel);
});

test('a version observed at two commits lists the runtime evidence without choosing a Git diff', async ({ page }) => {
  const commits = [deployed.commitSha, 'e'.repeat(64)];
  const revisions = commits.map(commitSha => ({ repositoryUrl, commitSha, signals: ['traces'] }));
  const versions = ready.versions.map(item => (item.version === deployed.version ? { ...item, revisions } : item));
  await installChanges(page, { ...ready, versions });
  await page.goto(url);
  await expect(deployments(page).getByRole('link', { name: /aaaaaaaa/u })).toHaveAttribute(
    'href',
    repositoryUrl + '/commit/' + baseline.commitSha
  );
  for (const sha of commits) await expect(details(page)).toContainText(sha.slice(0, 8), { useInnerText: true });
  await compare(page).press('Enter');
  const dialog = drawer(page);
  const totals = dialog.getByRole('region', { name: 'Version totals' });
  await expect(totals.getByRole('columnheader')).toHaveText(['Measure', '2.0', '2.1', 'Change']);
  await expect(dialog.getByRole('link', { name: 'View Git diff' })).toHaveCount(0);
});

test('deployment history remains usable without telemetry and only confirmed destinations become links', async ({
  page
}) => {
  await installChanges(page, history);
  await page.goto(url);
  const summary = details(page);
  await expect(summary).toContainText('Runtime observations unavailable');
  await expect(timeline(page)).toContainText('No samples for this measure');
  await expect(compare(page)).toBeDisabled();
  await expect(summary.getByRole('link', { name: /release/u })).toHaveAttribute('href', deployed.runUrl);
  await expect(summary.getByRole('link', { name: /bbbbbbbb/u })).toHaveAttribute(
    'href',
    repositoryUrl + '/commit/' + deployed.commitSha
  );
  // A suggested repository and a sibling path on the confirmed CI host are both untrusted.
  const row = deployments(page).getByRole('row').filter({ hasText: '2.2' });
  await row.getByRole('button').press('Enter');
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(summary).toContainText('dddddddd');
  await expect(summary).toContainText('Link not confirmed');
  await expect(summary.getByRole('link')).toHaveCount(0);
  await expect(row.getByRole('link')).toHaveCount(0);
  await expect(summary).not.toContainText('No runtime observation for this version');
  await expect(compare(page)).toBeDisabled();
});

test('offers registration only for an unassigned, observed deployment without a catalog conflict', async ({ page }) => {
  await installChanges(page);
  const data = { ...ready, entityId: null };
  await page.route('**/context/changes?*', route => route.fulfill({ json: { code: 0, data } }));
  let conflict = false;
  await page.route('**/observations/directory?*', route => {
    const row = {
      entity: null,
      identity: {
        workspaceId: 'default',
        entityId: null,
        entityType: 'service',
        serviceName: identity.serviceName,
        serviceNamespace: identity.serviceNamespace,
        deploymentEnvironment: identity.environment
      },
      signals: ['logs'],
      summary: null,
      state: 'empty',
      registrationConflict: conflict
    };
    const directory = {
      state: 'ready',
      window: { start, end },
      candidateLimit: null,
      totalElements: 1,
      pageIndex: 0,
      pageSize: 10,
      sort: 'name',
      order: 'asc',
      population: 'observed_server_spans',
      source: 'greptime_native_otlp',
      resolutionSeconds: 0,
      content: [row]
    };
    return route.fulfill({ json: { code: 0, data: directory } });
  });
  await page.goto(url);
  const register = page.getByRole('button', { name: 'Register observed services' });
  await expect(register).toBeVisible();
  await expect(details(page).getByRole('link')).toHaveCount(0);
  conflict = true;
  await page.reload();
  await expect(page.getByText(/Multiple registered resources match/u)).toBeVisible();
  await expect(register).toHaveCount(0);
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.1');
});

async function installAlert(page: Page, resolvedAt?: number, monitorId: number | null = null, longMessage?: string) {
  const endpoint = '/api/alerts/7/investigation';
  const snapshot = signalBody(endpoint, new URLSearchParams(range), 'alert-investigation');
  if (!snapshot || !('alertId' in snapshot)) throw new Error('Missing alert investigation fixture');
  const service = {
    ...snapshot.identity.identity,
    serviceNamespace: null,
    deploymentEnvironment: null,
    entityId: null,
    entityType: null,
    monitorId
  };
  const log = {
    ...sample,
    logRecordUid: 'failed-checkout',
    timeUnixNano: String(resolvedAt ? minute(17) : minute(8)) + '123456',
    observedTimeUnixNano: null,
    severityNumber: 17,
    severityText: 'ERROR',
    body: 'Checkout failed',
    identity: null,
    attributes: {},
    resourceAttributes: { 'service.version': resolvedAt ? latest.version : deployed.version }
  };
  const data = {
    ...snapshot,
    alert: resolvedAt ? { ...snapshot.alert, status: 'resolved', endAt: resolvedAt } : snapshot.alert,
    window: { start, end, anchor },
    identity: { ...snapshot.identity, identity: service },
    logs: {
      ...snapshot.logs,
      state: 'ready',
      reason: 'observed',
      records: longMessage
        ? [
            { ...log, body: longMessage },
            { ...log, logRecordUid: 'earlier-checkout', timeUnixNano: String(minute(7)) + '123456' }
          ]
        : [log]
    }
  };
  await page.route('**' + endpoint + '?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const window = { start: Number(params.get('start')), end: Number(params.get('end')), anchor };
    return route.fulfill({ json: { code: 0, data: { ...data, window }, msg: null } });
  });
}

async function zoomAlertPlot(page: Page) {
  const chart = timeline(page);
  const toggle = chart.getByRole('button', { name: 'Change timeline', exact: true });
  await toggle.press('Enter');
  await expect(chart.getByRole('button', { name: 'Changes (1)' })).toBeVisible();
  await expect(chart.getByRole('img')).toHaveCount(0);
  await toggle.press('Space');
  const measure = chart.getByRole('radio', { name: 'P95 latency' });
  await measure.press('Space');
  await expect(chart.getByRole('img', { name: /225 ms$/u })).toBeVisible();
  const plot = chart.getByRole('group', { name: /Drag to zoom/u });
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  if (!box) throw Error('Missing timeline');
  const original = page.url();
  const begin = () => page.mouse.move(box.x + box.width * 0.93, box.y + box.height * 0.48);
  const select = () => page.mouse.move(box.x + box.width * 0.22, box.y + box.height * 0.48, { steps: 8 });
  await begin();
  await page.mouse.down();
  await select();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page).toHaveURL(original);
  await begin();
  await page.mouse.down();
  await select();
  await page.mouse.up();
  const reset = chart.getByRole('button', { name: 'Reset range' });
  await expect(reset).toBeVisible();
  const params = new URL(page.url()).searchParams;
  expect(Number(params.get('start'))).toBeGreaterThan(anchor - 3_600_000);
  expect(Number(params.get('start'))).toBeLessThan(minute(-18));
  expect(Number(params.get('end'))).toBeGreaterThan(anchor);
  expect(Number(params.get('end'))).toBeLessThan(anchor + 900_000);
  await expect(measure).toBeChecked();
  await reset.press('Enter');
  await expect(page).toHaveURL(original);
  await expect(measure).toBeChecked();
  await expect(reset).toHaveCount(0);
}

test('expands a release thirty minutes before the trigger, inspects its change and restores the alert window', async ({
  page
}) => {
  await installChanges(page);
  await installAlert(page);
  const previous = { ...deployed, time: minute(-18) };
  const returnTo = '/alerts?status=firing';
  const saved = { ...range, timeZone: investigation.timeZone, returnTo };
  const original = '/alerts/7/investigate?' + new URLSearchParams(saved).toString();
  await page.route('**/observations/context/changes?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const from = Number(params.get('start'));
    const to = Number(params.get('end'));
    const inside = from <= previous.time;
    const data = {
      ...ready,
      start: from,
      end: to,
      previous: inside ? null : previous,
      events: inside ? [previous] : []
    };
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.route('**/observations/context/insights?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const data = {
      start: Number(params.get('start')),
      end: Number(params.get('end')),
      totalFindings: 0,
      findings: [],
      comparableGroups: 0,
      requests: 42
    };
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.goto(original);
  const lead = page.getByRole('region', { name: 'Releases & changes' });
  const include = lead.getByRole('button', { name: 'Include in timeline' });
  const marker = timeline(page).getByRole('button', { name: /^2\.1 ·/u });
  const picker = page.getByRole('button', { name: /Investigation window/u });
  await expect(lead).toContainText('No changes in this window');
  await expect(lead).toContainText('Deployed before this window');
  await expect(marker).toHaveCount(0);
  await include.press('Enter');
  await expect(marker).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({ ...saved, start: String(minute(-33)) });
  await marker.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Releases & changes' });
  await expect(panel.getByRole('link', { name: 'View deployment' })).toHaveAttribute(
    'href',
    new RegExp('anchor=' + anchor)
  );
  await expect(panel.getByRole('link', { name: 'release #6' }).first()).toHaveAttribute('href', deployed.runUrl);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(marker).toBeFocused();
  await page.goBack();
  await expect(include).toBeVisible();
  await expect(page).toHaveURL(original);
  await picker.press('Enter');
  const editor = page.getByRole('dialog', { name: 'Investigation window' });
  await expect(editor).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(picker).toBeFocused();
  await picker.click();
  await expect(editor).toContainText(investigation.timeZone);
  await editor.getByRole('button', { name: '1 hr', exact: true }).click();
  await expect(marker).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    ...saved,
    start: String(anchor - 3_600_000),
    end: String(anchor + 900_000)
  });
  await zoomAlertPlot(page);
  await page.reload();
  await expect(marker).toBeVisible();
  await timeline(page).getByRole('button', { name: 'Changes (1)' }).click();
  await expect(panel.getByRole('link', { name: 'View deployment' })).toBeVisible();
});

test('opening release details clears the active timeline tooltip until the drawer closes', async ({ page }) => {
  await installChanges(page);
  await installAlert(page);
  await page.goto(
    '/alerts/7/investigate?' + new URLSearchParams({ ...range, timeZone: investigation.timeZone }).toString()
  );
  const chart = timeline(page);
  const bar = chart.getByRole('img').first();
  const tooltip = chart.getByRole('tooltip');
  const changes = chart.getByRole('button', { name: /^Changes \(/u });
  const drawer = page.getByRole('dialog', { name: 'Releases & changes' });
  await bar.hover();
  await expect(tooltip).toBeVisible();
  // Check the first render, before the tooltip's delayed mouse-leave can hide an overlap.
  const firstFrame = await changes.evaluateHandle(button => {
    const tip = button.closest('section')!.querySelector('[role="tooltip"]')!;
    const frame: { visible?: boolean } = {};
    const observer = new MutationObserver(() => {
      frame.visible = tip.getClientRects().length > 0;
      observer.disconnect();
    });
    observer.observe(button, { attributeFilter: ['aria-expanded'] });
    return frame;
  });
  await changes.press('Enter');
  await expect(drawer).toBeVisible();
  expect(await firstFrame.jsonValue()).toEqual({ visible: false });
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(changes).toBeFocused();
  await page.mouse.move(0, 0);
  await bar.hover();
  await expect(tooltip).toBeVisible();
});

test('pulses only the firing dot and respects reduced motion without a leading stripe', async ({ page }) => {
  await installChanges(page);
  await installAlert(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(
    '/alerts/7/investigate?' + new URLSearchParams({ ...range, timeZone: investigation.timeZone }).toString()
  );
  const current = page.getByRole('region', { name: 'Current alert status' });
  const status = current.getByRole('status');
  await expect(current).toHaveCSS('border-inline-start-width', '0px');
  await expect(status).toHaveText('Firing');
  await expect(status).toHaveCSS('animation-name', 'none');
  const dotAnimation = () => status.evaluate(el => getComputedStyle(el, '::before').animationName);
  await expect.poll(dotAnimation).not.toBe('none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(dotAnimation).toBe('none');
  await expect(status).toHaveText('Firing');
});

test('keeps the trigger window and keyboard focus while live checks change and the alert resolves', async ({
  page
}) => {
  await page.clock.install({ time: new Date(minute(122)) });
  await installChanges(page);
  await installAlert(page, undefined, 42);
  let checks = 0;
  let details = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/alerts/7/investigation') details++;
  });
  await page.route('**/api/monitor/42/investigation?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const window = { start: Number(params.get('start')), end: Number(params.get('end')) };
    expect(window.end - window.start).toBe(900_000);
    expect(window.start).toBeGreaterThan(end);
    checks++;
    const firing = checks < 3;
    const event = {
      observedAt: window.end - 1_000,
      durationMillis: 10,
      outcome: checks === 1 ? 'FAILURE' : 'SUCCESS',
      collectorId: 'collector',
      target: 'checkout',
      metricSet: 'summary',
      failureClass: checks === 1 ? 'COLLECTION' : 'NONE',
      phase: 'UNKNOWN',
      fieldCount: 2,
      rowCount: 1
    };
    const data = {
      monitorId: 42,
      window,
      collection: { state: 'ready', source: 'greptime_collection_events', event },
      binding: { state: 'empty', identity: null },
      alerts: {
        source: 'current_alerts',
        scope: 'current',
        state: firing ? 'ready' : 'empty',
        activeCount: firing ? 1 : 0,
        previews: firing ? [{ id: 7, activeAt: anchor, status: 'firing', severity: 'critical', summary: null }] : []
      }
    };
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.goto(
    '/alerts/7/investigate?' + new URLSearchParams({ ...range, timeZone: investigation.timeZone }).toString()
  );
  const root = page.locator('[data-alert-investigation]');
  const status = root.getByRole('region', { name: 'Current alert status' });
  await expect(status).toContainText('Failed');
  await expect(status).toContainText('1 hr 50 min');
  const fixed = await root.locator('header dl').innerText();
  const initial = page.url();
  const tab = root.getByRole('tab').nth(1);
  await root.getByRole('tab').first().press('ArrowRight');
  await page.clock.fastForward(10_100);
  await expect(status).toContainText('Succeeded');
  await expect(status).toContainText('Firing');
  expect(details).toBe(1);
  await expect(tab).toBeFocused();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  expect(await root.locator('header dl').innerText()).toBe(fixed);
  await installAlert(page, minute(123), 42);
  await page.clock.fastForward(10_100);
  await expect(root.locator(':scope > header')).toContainText('Resolved');
  await expect(status).toHaveCount(0);
  await page.clock.fastForward(61_000);
  expect(checks).toBe(3);
  expect(details).toBe(2);
  expect(page.url()).toBe(initial);
});

test('alert evidence rows keep long exceptions clear of adjacent times and copy controls on narrow screens', async ({
  page
}) => {
  const message =
    'java.lang.NullPointerException: ' + 'Cannot invoke method because the return value is null. '.repeat(4);
  await installChanges(page);
  await installAlert(page, undefined, null, message);
  await page.goto(
    '/alerts/7/investigate?' + new URLSearchParams({ ...range, timeZone: investigation.timeZone }).toString()
  );
  const rows = page.getByRole('region', { name: 'Alert log records' }).getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(message.trim());
  for (const width of [390, 421, 480, 708]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(
        () =>
          rows.evaluateAll(([first, next]) => {
            const text = first?.querySelector('p');
            const button = first?.querySelector('button');
            if (!first || !next || !text || !button) return false;
            const row = first.getBoundingClientRect();
            const box = text.getBoundingClientRect();
            const copy = button.getBoundingClientRect();
            const bottom = getComputedStyle(text).overflowY === 'visible' ? box.top + text.scrollHeight : box.bottom;
            return (
              box.width >= 128 &&
              box.right <= copy.left + 1 &&
              copy.right <= row.right + 1 &&
              Math.max(bottom, copy.bottom) <= next.getBoundingClientRect().top + 1
            );
          }),
        { message: 'Log row overlap or clipping at width ' + width }
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await rows.first().press('Enter');
  await expect(page).toHaveURL(
    url => url.pathname === '/explore' && url.searchParams.get('logRecordUid') === 'failed-checkout'
  );
});

test('alert evidence tabs stay visible and keyboard accessible together at 390px', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await installChanges(page);
  await installAlert(page);
  await page.goto(
    '/alerts/7/investigate?' + new URLSearchParams({ ...range, timeZone: investigation.timeZone }).toString()
  );
  const root = page.locator('[data-alert-investigation]');
  const bar = root.getByRole('tablist');
  const tabs = bar.getByRole('tab');
  await expect(tabs).toHaveCount(5);
  await expect(root.getByRole('region', { name: 'Alert log records' })).toContainText('Checkout failed');
  await bar.scrollIntoViewIfNeeded();
  for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 0.99 });
  await tabs.first().press('End');
  await expect(tabs.last()).toBeFocused();
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
  await tabs.last().press('ArrowRight');
  await expect(tabs.first()).toBeFocused();
  await expect(root.getByRole('tabpanel')).toContainText('Checkout failed');
  expect(errors).toEqual([]);
});

test('keeps a later incident in the log list without promoting it above the resolved alert', async ({ page }) => {
  const resolved = minute(14);
  await installChanges(page);
  await installAlert(page, resolved);
  const later = {
    ...sample,
    dimension: 'service.version',
    value: latest.version,
    kind: 'ERROR_RATE',
    seenAt: minute(17),
    cohort: { requests: 12, errors: 9, meanLatencyMs: 175 },
    comparison: { requests: 30, errors: 0, meanLatencyMs: 30 }
  };
  await page.route('**/context/insights?*', route => {
    const to = Number(new URL(route.request().url()).searchParams.get('end'));
    const findings = to >= later.seenAt ? [later] : [];
    const data = {
      start,
      end: to,
      requests: findings.length ? 42 : 30,
      comparableGroups: 2,
      totalFindings: findings.length,
      findings
    };
    return route.fulfill({ json: { code: 0, data } });
  });
  const read = page.waitForRequest('**/observations/context/insights?*');
  await page.goto(
    '/alerts/7/investigate?' + new URLSearchParams({ ...range, timeZone: investigation.timeZone }).toString()
  );
  const lead = page.getByRole('region', { name: 'Releases & changes' });
  await expect(lead).toContainText('2.1');
  await expect(lead).not.toContainText('2.2');
  await expect(page.getByRole('button', { name: 'Open error log' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Alert log records' })).toContainText('Checkout failed');
  expect(new URL((await read).url()).searchParams.get('end')).toBe(String(resolved - 1));
  const full = page.waitForResponse(
    response =>
      response.url().includes('/context/insights?') && new URL(response.url()).searchParams.get('end') === range.end
  );
  await lead.getByRole('button', { name: 'View service changes' }).click();
  await full;
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.1');
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(range);
  const shortcut = page.getByRole('link', { name: 'Open trace for failed request', exact: true });
  await expect(shortcut).toHaveCount(0);
  await timeline(page)
    .getByRole('button', { name: /^2\.2 ·/u })
    .click();
  await expect(shortcut).toHaveAttribute('href', /traceId=/u);
  await expect(page.getByText('9 / 12', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back to deployment at alert time' }).click();
  await expect(shortcut).toHaveCount(0);
});

async function installIssue(page: Page, last = minute(8)) {
  const id = '0855b683-4d32-4ce5-8b3c-614755d1234f';
  const firstNs = String(minute(8)) + '123456';
  const impact = { unique: 0, unidentified: 1 };
  const issue = {
    id,
    firstNs,
    lastNs: String(last) + '123456',
    service: identity.serviceName,
    message: 'Quantity out of bounds',
    occurrences: 1,
    frame: 'Cart.java',
    explicitFingerprint: null,
    type: 'InvalidQuantity',
    users: impact,
    sessions: impact
  };
  const uid = 'failed-checkout';
  const release = deployed.version;
  const responses = new Map<string, unknown>([
    ['', { state: 'ready', errors: 1, ungrouped: 0, matchedIssues: 1, items: [issue] }],
    [
      '/' + id,
      {
        state: 'ready',
        id,
        occurrences: 1,
        items: [{ uid, release, nanos: issue.lastNs, message: issue.message, destination: 'ready' }]
      }
    ],
    ['/' + id + '/lifecycle', { editable: false, timeline: { status: 'open', owner: null, revision: 0, changes: [] } }],
    [
      '/' + id + '/suspect-commit',
      {
        state: 'matched',
        release,
        firstNs,
        uid,
        commit: 'f'.repeat(40),
        revision: deployed.commitSha,
        path: 'src/Cart.java',
        line: 31,
        authored: new Date(minute(4)).toISOString(),
        nearby: [],
        comparison: {
          repositoryUrl,
          source: deployed.source,
          eventId: deployed.eventId,
          baselineVersion: baseline.version,
          baselineRevision: baseline.commitSha,
          baselineSource: baseline.source,
          baselineEventId: baseline.eventId,
          state: 'changed'
        }
      }
    ]
  ]);
  const api = '/api/logs/error-issues';
  await page.route('**' + api + '**', route => {
    const target = new URL(route.request().url());
    const data = responses.get(target.pathname.slice(api.length));
    if (target.pathname === api) {
      expect(target.searchParams.get('release')).toBe(release);
      // The issue list uses the first error inside the filter. The Git lookup uses the first retained one.
      issue.firstNs = Number(target.searchParams.get('start')) > minute(8) ? issue.lastNs : firstNs;
    }
    return route.fulfill({ json: { code: 0, data } });
  });
}

test('reopens a prior deployment for an earlier first error without attributing the line to the short window', async ({
  page
}) => {
  const narrow = minute(10);
  const observed = minute(11);
  const signals = ['logs'];
  const revisions = [{ repositoryUrl, commitSha: deployed.commitSha, signals }];
  const versions = [{ version: deployed.version, firstSeen: observed, lastSeen: observed, signals, revisions }];
  const deploymentEvent = JSON.stringify([deployed.source, deployed.eventId]);
  await installChanges(page, { ...ready, events: [deployed, baseline] });
  await installIssue(page, observed);
  await page.route('**/observations/context/changes?*', route => {
    const from = Number(new URL(route.request().url()).searchParams.get('start'));
    if (from !== deployed.time && from !== narrow) return route.fallback();
    const data = {
      ...ready,
      start: from,
      versions,
      trend: [],
      events: from === narrow ? [] : [deployed],
      previous: from === narrow ? deployed : baseline
    };
    return route.fulfill({ json: { code: 0, data } });
  });
  const target = new URLSearchParams({
    ...investigation,
    ...identity,
    start: String(narrow),
    deploymentEvent,
    inspect: 'commit'
  });
  await page.goto('/observability/services?' + target.toString());
  const panel = page.getByRole('dialog');
  await expect(panel.getByText(/first retained error predates the window/u)).toBeVisible();
  await expect(panel.getByRole('link', { name: 'src/Cart.java:31' })).toHaveAttribute(
    'href',
    repositoryUrl + '/blob/' + deployed.commitSha + '/src/Cart.java#L31'
  );
  const changed = panel.getByText('This line changed', { exact: true });
  await expect(changed).toHaveCount(0);
  await panel.getByRole('button', { name: 'Review from deployment time' }).press('Enter');
  await expect(changed).toBeVisible();
  target.set('start', String(deployed.time));
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(Object.fromEntries(target));
  await page.goBack();
  await expect(panel.getByRole('button', { name: 'Review from deployment time' })).toBeVisible();
  await expect(changed).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('opens a verified line from an alert and keeps the deployed revision separate from the last edit', async ({
  page
}) => {
  const revisions = [{ repositoryUrl, commitSha: deployed.commitSha, signals: ['logs'] }];
  const versions = ready.versions.map(row =>
    row.version === deployed.version ? { ...row, signals: ['logs', 'traces'], revisions } : row
  );
  await installChanges(page, { ...ready, versions });
  await installAlert(page);
  await installIssue(page);
  const alert = { ...range, timeZone: investigation.timeZone, returnTo: '/alerts' };
  await page.goto('/alerts/7/investigate?' + new URLSearchParams(alert).toString());
  await page.getByRole('link', { name: 'Find suspect commit' }).press('Enter');
  const panel = page.getByRole('dialog');
  await expect(panel.getByText('This line changed', { exact: true })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'src/Cart.java:31' })).toHaveAttribute(
    'href',
    repositoryUrl + '/blob/' + deployed.commitSha + '/src/Cart.java#L31'
  );
  for (const [sha, copy] of [
    ['f'.repeat(40), 'Copy full candidate commit SHA'],
    [deployed.commitSha, 'Copy full deployed commit SHA']
  ] as const) {
    const link = panel.getByRole('link', { name: sha, exact: true });
    await expect(link).toHaveAttribute('href', repositoryUrl + '/commit/' + sha);
    await expect(link).toHaveAttribute('aria-label', sha);
    await expect(link).toHaveText(sha.slice(0, 12));
    await expect(panel.getByRole('button', { name: copy, exact: true })).toBeVisible();
  }
  await expect(panel.getByRole('button', { name: 'Copy git diff command', exact: true })).toBeVisible();
  await checkAccessibility(page);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await page.getByRole('link', { name: /Alert investigation/u }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Checkout latency' })).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(alert);
});

test('returning from a failed request leaves a dismissed suspect panel closed and preserves the rollback', async ({
  page
}) => {
  const revisions = [{ repositoryUrl, commitSha: deployed.commitSha, signals: ['logs'] }];
  const versions = ready.versions.map(row =>
    row.version === deployed.version ? { ...row, signals: ['logs', 'traces'], revisions } : row
  );
  const restored = { ...release(baseline.version, 16, 'a'), rollback: true };
  const context = { ...ready, versions, events: [restored, failed, deployed, baseline] };
  await installChanges(page, context);
  await installIssue(page);
  await page.route('**/observations/context/changes?*', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('start') !== String(deployed.time + 1)) return route.fallback();
    const phase = phaseResponse(context, params, false);
    const requestGroups = [{ ...phase.requestGroups[0], sample: { ...sample, sampleTime: minute(7) } }];
    return route.fulfill({ json: { code: 0, data: { ...phase, requestGroups } } });
  });
  const deploymentEvent = JSON.stringify([deployed.source, deployed.eventId]);
  const releaseQuery = { ...investigation, ...identity, deploymentEvent };
  const inspect = { ...releaseQuery, inspect: 'commit', insightSource: 'logs' };
  await page.goto('/observability/services?' + new URLSearchParams(inspect).toString());
  const panel = page.getByRole('dialog');
  await expect(panel.getByText('This line changed', { exact: true })).toBeVisible();
  const sampleLink = panel.locator('a[href*="logRecordUid="]').first();
  const sampleUrl = new URL((await sampleLink.getAttribute('href'))!, page.url());
  const issueReturn = new URL(sampleUrl.searchParams.get('servicesReturnTo')!, page.url());
  expect(Object.fromEntries(issueReturn.searchParams)).toEqual(inspect);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/[?&]inspect=/u);
  await expect(page.getByRole('region', { name: 'Related evidence' }).locator('tbody button').first()).toBeFocused();
  const review = page.getByRole('region', { name: 'Rollback verification' });
  const trace = review.getByRole('link', { name: /Open failed trace/u });
  await expect(trace).toBeVisible();
  await expect(trace).not.toHaveAttribute('href', /%26inspect%3Dcommit/u);
  const request = new URL((await trace.getAttribute('href'))!, page.url());
  const back = new URL(request.searchParams.get('servicesReturnTo')!, page.url());
  expect(Object.fromEntries(back.searchParams)).toEqual(releaseQuery);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(releaseQuery);
  await page.goto(back.href);
  await expect(review.getByRole('listitem').nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(review.getByRole('listitem').last().getByRole('link')).toHaveAttribute('href', pipeline.url + '/16');
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Find suspect commit' }).press('Enter');
  await expect(panel.getByText('This line changed', { exact: true })).toBeVisible();
});

test('link editors restore the exact action after cancellation and keep Escape inside the drawer', async ({ page }) => {
  await installChanges(page);
  await page.goto(url);
  const manage = page.getByRole('button', { name: 'Manage links' });
  await manage.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Manage links' });
  const repo = panel.getByRole('button', { name: 'Add repository' });
  const ci = panel.getByRole('button', { name: 'Add pipeline' });
  await repo.press('Enter');
  const platform = panel.getByRole('radio', { name: 'Other Git host' });
  await expect(platform).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(platform).toBeVisible();
  const cancel = panel.getByRole('button', { name: 'Cancel' });
  await cancel.press('Enter');
  await expect(repo).toBeFocused();
  await ci.press('Enter');
  await expect(panel.getByRole('textbox', { name: 'Pipeline ID' })).toBeFocused();
  await cancel.press('Enter');
  await expect(ci).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(manage).toBeFocused();
});

test('switching from a suspect commit to metrics returns to that signal on the same deployment', async ({ page }) => {
  const revisions = [{ repositoryUrl, commitSha: deployed.commitSha, signals: ['logs'] }];
  const versions = ready.versions.map(row =>
    row.version === deployed.version ? { ...row, signals: ['logs', 'traces', 'metrics'], revisions } : row
  );
  await installChanges(page, { ...ready, versions });
  await installAlert(page);
  await installIssue(page);
  await routeMetricInventory(page, []);
  const alert = { ...range, timeZone: investigation.timeZone, returnTo: '/alerts' };
  await page.goto('/alerts/7/investigate?' + new URLSearchParams(alert).toString());
  await page.getByRole('link', { name: 'Find suspect commit' }).click();
  const panel = page.getByRole('dialog');
  await expect(panel.getByText('This line changed', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  const evidence = page.getByRole('region', { name: 'Related evidence' });
  await evidence.getByText('Metrics', { exact: true }).click();
  const toMetrics = evidence.getByRole('link', { name: 'Open metrics' });
  const target = new URL((await toMetrics.getAttribute('href'))!, page.url()).searchParams;
  const back = target.get('servicesReturnTo');
  expect(back).toBeTruthy();
  const deploymentEvent = JSON.stringify([deployed.source, deployed.eventId]);
  const chosen = new URL(back!, page.url()).searchParams;
  expect(chosen.has('inspect')).toBe(false);
  expect(Object.fromEntries(chosen)).toMatchObject({
    ...identity,
    ...investigation,
    deploymentEvent,
    insightSource: 'infrastructure'
  });
  await page.getByRole('link', { name: /Alert investigation/u }).click();
  await page.getByRole('link', { name: 'Service metrics by version' }).click();
  await expect(evidence).toBeFocused();
  await expect
    .poll(async () => (await evidence.boundingBox())?.y ?? Infinity)
    .toBeLessThan(page.viewportSize()!.height / 3);
  await expect(toMetrics).toBeInViewport();
  await expect(panel).toBeHidden();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(Object.fromEntries(chosen));
  await page.getByRole('link', { name: /Alert investigation/u }).click();
  await expect(page.getByRole('heading', { name: 'Checkout latency' })).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(alert);
});

test('an alert shows a confirmed pre-alert commit with a direct path to the failed request', async ({ page }) => {
  await installChanges(page);
  await installAlert(page);
  const cohort = { requests: 10, errors: 2, meanLatencyMs: 160 };
  const finding = {
    ...sample,
    dimension: 'service.version',
    value: deployed.version,
    kind: 'ERROR_RATE',
    seenAt: minute(8),
    cohort,
    comparison: { requests: 32, errors: 2, meanLatencyMs: 32 }
  };
  const data = { start, end, requests: 42, comparableGroups: 2, totalFindings: 1, findings: [finding] };
  await page.route('**/context/insights?*', route => route.fulfill({ json: { code: 0, data } }));
  const alert = { ...range, timeZone: investigation.timeZone, returnTo: '/alerts' };
  await page.goto('/alerts/7/investigate?' + new URLSearchParams(alert).toString());
  const lead = page.getByRole('region', { name: 'Releases & changes' });
  await expect(lead.getByRole('link', { name: /bbbbbbbb/u })).toHaveAttribute(
    'href',
    repositoryUrl + '/commit/' + deployed.commitSha
  );
  await expect(lead).toContainText('2 / 10');
  const timestamp = page.getByRole('region', { name: 'Alert log records' }).locator('time').first();
  await expect(timestamp).toBeVisible();
  expect(await timestamp.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(page.getByTestId('shell-time-policy')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Investigation window/ })).toContainText(investigation.timeZone);
  await expect(lead.getByRole('link', { name: 'Open trace for failed request' })).toHaveAttribute('href', /traceId=/u);
  await expect(lead).not.toContainText('2.2');
  await lead.getByRole('button', { name: 'View service changes' }).press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Releases & changes' })).toBeAttached();
  await expect(details(page).getByRole('link', { name: 'View Git diff' })).toHaveAttribute(
    'href',
    repositoryUrl + '/compare/' + baseline.commitSha + '..' + deployed.commitSha
  );
  await timeline(page).getByRole('img').first().hover();
  await expect(timeline(page).getByRole('tooltip')).toBeVisible();
  const failedRequest = page.getByRole('link', { name: 'Open trace for failed request', exact: true });
  await expect(failedRequest).toHaveAttribute('href', /traceId=/);
  const request = new URL((await failedRequest.getAttribute('href'))!, page.url());
  expect(Object.fromEntries(request.searchParams)).toMatchObject({ ...range, ...sample });
  await deployments(page)
    .getByRole('button', { name: /^Inspect 2\.2 deployed/u })
    .click();
  await page.getByRole('button', { name: 'Back to deployment at alert time' }).click();
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.1');
});

test('an ambiguous service requires a choice and returns to the original alert investigation', async ({ page }) => {
  await installChanges(page);
  await installAlert(page);
  const candidates = [identity, { ...identity, environment: 'staging' }];
  const partial = { serviceName: identity.serviceName, resolve: 'true' };
  await page.route(
    endpoint => endpoint.pathname === base + 'context/changes' && endpoint.searchParams.has('resolve'),
    route => route.fulfill({ json: { code: 0, data: { ...empty, state: 'ambiguous', candidates }, msg: null } })
  );
  const alert = { ...range, timeZone: investigation.timeZone, returnTo: '/alerts?status=firing&pageIndex=3' };
  const initial = page.waitForRequest('**/context/changes?*');
  await page.goto('/alerts/7/investigate?' + new URLSearchParams(alert).toString());
  const lead = page.getByRole('region', { name: 'Releases & changes' });
  await expect(lead).toContainText('Several deployments match');
  await expect(lead.getByRole('link')).toHaveCount(0);
  await lead.getByRole('button', { name: 'View service changes' }).press('Enter');
  expect(Object.fromEntries(new URL((await initial).url()).searchParams)).toEqual({ ...range, ...partial });
  const canary = page.getByRole('button', { name: 'checkout / commerce / canary' });
  await expect(canary).toBeVisible();
  expect(new URL(page.url()).searchParams.has('returnTo')).toBe(false);
  await expect(page.getByRole('button', { name: 'checkout / commerce / staging' })).toBeVisible();
  await expect(deployments(page)).toHaveCount(0);
  await expect(compare(page)).toHaveCount(0);
  const exact = page.waitForRequest('**/context/changes?*');
  await canary.press('Enter');
  expect(Object.fromEntries(new URL((await exact).url()).searchParams)).toEqual(scope);
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.1');
  const query = new URL(page.url()).searchParams;
  expect(Object.fromEntries(query)).toMatchObject({ ...identity, ...investigation });
  expect(query.has('resolve')).toBe(false);
  await deployments(page)
    .getByRole('button', { name: /^Inspect 2\.2 deployed/u })
    .press('Enter');
  await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.2');
  await page.getByRole('link', { name: /Alert investigation/u }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Checkout latency' })).toBeVisible();
  const returned = new URL(page.url());
  expect(returned.pathname).toEqual('/alerts/7/investigate');
  expect(Object.fromEntries(returned.searchParams)).toEqual(alert);
});

async function expectFitsHorizontally(target: Locator) {
  await expect(target).toBeVisible();
  await expect
    .poll(() =>
      target.evaluate(element => {
        const rect = element.getBoundingClientRect();
        return rect.left >= -1 && rect.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1;
      })
    )
    .toBe(true);
}

test('long localized measure names stay inside the narrow timeline', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hertzbeat.locale', 'pt-BR'));
  await page.setViewportSize({ width: 390, height: 901 });
  await installChanges(page);
  await page.goto(url);
  const chart = page.getByRole('region', { name: 'Linha do tempo' });
  await expectFitsHorizontally(chart);
  for (const name of ['Taxa de erros', 'Solicitações observadas', 'Latência P95']) {
    const label = chart.getByText(name, { exact: true });
    await expectFitsHorizontally(label);
    await label.click();
    await expect(chart.getByRole('radio', { name })).toBeChecked();
  }
});

for (const width of [390, 900, 1331]) {
  test('keeps release controls and four comparison columns readable at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await installChanges(page);
    await page.goto(url);
    const chart = timeline(page);
    const evidence = page.getByRole('region', { name: 'Related evidence' });
    await expect(details(page).getByRole('link', { name: 'Code review #6', exact: true })).toBeVisible();
    await expect(compare(page)).toBeEnabled();
    for (const target of [details(page), chart, deployments(page).getByRole('table'), evidence, compare(page)]) {
      await expectFitsHorizontally(target);
    }
    await expect(chart.getByRole('img', { name: / · 20%$/u })).toBeVisible();
    await chart.getByRole('radio', { name: 'P95 latency' }).press('Space');
    await expect(chart.getByRole('img', { name: / · 225 ms$/u })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    await compare(page).press('Enter');
    const dialog = drawer(page);
    const totals = dialog.getByRole('region', { name: 'Version totals' });
    await expectFitsHorizontally(totals);
    await expectFitsHorizontally(dialog.getByRole('region', { name: 'Endpoint comparison' }));
    await expectFitsHorizontally(dialog.getByRole('region', { name: 'Observed error types' }));
    await expect(totals.getByRole('columnheader')).toHaveCount(4);
    await expect
      .poll(() =>
        totals.getByRole('columnheader').evaluateAll(headers => {
          const cells = headers.map(header => header.getBoundingClientRect());
          const row = headers[0].parentElement!.getBoundingClientRect();
          return cells.every(
            (cell, index) => cell.width >= row.width * 0.2 && (index === 0 || cells[index - 1].right <= cell.left + 1)
          );
        })
      )
      .toBe(true);
    const sampleLink = dialog.getByRole('link', { name: '2.1 · Open trace for failed request' });
    await dialog.getByRole('combobox', { name: 'Comparison version' }).press('Tab');
    await expect(sampleLink).toBeFocused();
    await expect(sampleLink).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(compare(page)).toBeFocused();
    await expect(deployments(page).getByRole('button', { pressed: true })).toHaveText('2.1');
  });
}
