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

import type { Frame, Page } from '@playwright/test';
import { api, button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { purchase, range, scope, type Purchase } from './pr-orders';
import { recordCalls, inspectPages, type Calls } from './pr-topology-pages';

const observation = '/api/entities/services/observations';
const listPath = (batch: Purchase) => '/observability/services?' + new URLSearchParams(range(batch)).toString();
const row = (page: Page, batch: Purchase, env = batch.primary) =>
  page.getByRole('row').filter({
    hasText: batch.namespace + ' · ' + env,
    has: button(page, batch.checkout)
  });
function location(page: Page, path: string, expected: Record<string, string>) {
  const current = new URL(page.url());
  expect(current.pathname).toBe(path);
  for (const [key, value] of Object.entries(expected)) expect(current.searchParams.getAll(key), key).toEqual([value]);
  return current.searchParams;
}

type Counts = { requestCount: number; errorCount: number; errorRate: number };
type Relation = {
  graph: {
    nodes: { id: string; entityName: string; namespace: string; environment: string }[];
    edges: {
      sourceNodeId: string;
      targetNodeId: string;
      relationSource: string;
      sampleTraceId: string;
      sampleSpanId: string;
      redMetrics: Counts;
    }[];
    partial: boolean;
  };
};
async function inspectMap(page: Page, batch: Purchase, secondary: boolean) {
  const environment = secondary ? batch.secondary : batch.primary;
  const counts = secondary
    ? { requestCount: 2, errorCount: 0, errorRate: 0 }
    : { requestCount: 5, errorCount: 1, errorRate: 0.2 };
  await page.goto(listPath(batch));
  const r = row(page, batch, environment);
  await expect(r).toHaveCount(1);
  const response = await exchange(page, 'GET', '/api/topology/relations', () =>
    button(r, 'Service map · ' + batch.checkout).click()
  );
  const { graph } = await responseData<Relation>(response);
  const context = {
    ...range(batch),
    environment,
    centerNamespace: batch.namespace,
    centerService: batch.checkout,
    sourceKind: 'otlp-trace-call'
  };
  const params = location(page, '/topology', context);
  expect(graph.partial).toBe(false);
  expect(graph.nodes.map(n => n.entityName).sort()).toEqual([batch.checkout, batch.storefront].sort());
  for (const node of graph.nodes) expect(node).toMatchObject({ environment, namespace: batch.namespace });
  const id = (name: string) => graph.nodes.find(n => n.entityName === name)!.id;
  expect(params.get('centerNodeId')).toBe(id(batch.checkout));
  expect(graph.edges).toHaveLength(1);
  const edge = graph.edges[0];
  expect(edge).toMatchObject({
    sourceNodeId: id(batch.storefront),
    targetNodeId: id(batch.checkout),
    relationSource: 'otlp-trace-call',
    redMetrics: counts
  });
  expect(batch.records.filter(x => x.environment === environment).map(x => x.traceId)).toContain(edge.sampleTraceId);
  evidence(batch.checkout + '-graph-' + environment, { graph, context });
  await button(page, 'Toggle evidence').click();
  const edgeRow = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Edge', exact: true }) });
  await expect(edgeRow).toHaveCount(1);
  await expect(edgeRow).toContainText(batch.checkout);
  await expect(edgeRow).toContainText(secondary ? '0.00%' : '20.00%');
  await capture(page, batch.checkout + '-graph-' + environment);
  const open = page.getByRole('link', { name: 'Open trace', exact: true });
  if (secondary) {
    await expect(open).toHaveCount(0);
    return;
  }
  const { traceId, spanId } = batch.records[2];
  expect(edge.sampleTraceId).toBe(traceId);
  await open.click();
  await expect(page.locator('[data-trace-selected-identity]')).toContainText(spanId);
  const trace = location(page, '/explore', { ...range(batch), signal: 'traces', traceId, spanId });
  expect(trace.get('returnTo')).toContain('/topology?');
  await button(page, 'Back to service map').click();
  await expect(button(page, 'Toggle evidence')).toBeVisible();
  expect(location(page, '/topology', context).get('nodeId')).toBe(id(batch.checkout));
}
test(
  'Service performance • endpoint errors and two scoped service maps',
  { tag: '@service-map' },
  async ({ page, tag }) => {
    test.setTimeout(270_000);
    let calls: Calls | undefined;
    const batch = await purchase(page, tag, undefined, async service => {
      calls = await recordCalls(service);
    });
    const { traceId, spanId, body } = batch.records[2];
    const dialog = page.getByRole('dialog', { name: batch.checkout, exact: true });
    await test.step('Compare the error counts, rates and signal sources for the two environments', async () => {
      await page.goto(listPath(batch));
      const selected = row(page, batch);
      await expect(selected).toHaveCount(1);
      await expect(selected.getByRole('cell', { name: '20%', exact: true })).toBeVisible();
      await expect(selected.getByRole('cell', { name: '1', exact: true })).toBeVisible();
      await expect(selected).toContainText('Metrics · Logs · Traces');
      const other = row(page, batch, batch.secondary);
      await expect(other.getByRole('cell', { name: '0%', exact: true })).toBeVisible();
      await button(selected, batch.checkout).click();
      const overview = dialog.getByRole('region', { name: 'Service overview' });
      await expect(
        overview.getByRole('cell', { name: /Observed requests.*5/ }).filter({ hasText: /^5$/ })
      ).toBeVisible();
      await expect(overview.getByRole('cell', { name: /Error requests.*1/ }).filter({ hasText: /^1$/ })).toBeVisible();
      location(page, '/observability/services', scope(batch));
      await capture(page, tag + '-performance');
    });
    await test.step('Inspect only failed calls, open the measured server span and return to that endpoint', async () => {
      await button(dialog, 'Error requests · POST /checkout · 1').click();
      const open = button(dialog, 'Open trace · ' + spanId);
      await expect(open).toBeVisible();
      await expect(button(dialog, /^Open trace · /)).toHaveCount(1);
      const endpoint = { ...scope(batch), endpointTraceId: traceId, endpointSpanId: spanId, endpointErrors: 'true' };
      location(page, '/observability/services', endpoint);
      await open.click();
      await expect(page.locator('[data-trace-selected-identity]')).toContainText(spanId);
      location(page, '/explore', { ...range(batch), signal: 'traces', traceId, spanId });
      await button(page, 'Back to services').click();
      await expect(open).toBeVisible();
      location(page, '/observability/services', endpoint);
      await button(dialog, 'Back to endpoints').click();
      await expect(open).toHaveCount(0);
    });
    await test.step('Open the logs for the selected service and keep its absolute time and deployment on return', async () => {
      const transitions: string[] = [];
      const track = (frame: Frame) => {
        if (frame !== page.mainFrame()) return;
        const { pathname } = new URL(frame.url());
        if (transitions.at(-1) !== pathname && (transitions.length || pathname === '/explore'))
          transitions.push(pathname);
      };
      page.on('framenavigated', track);
      await button(dialog, 'Open service logs').click();
      const rows = page.locator('[data-log-index]');
      await expect(rows).toHaveCount(5);
      await expect(rows.nth(3)).toContainText(body);
      location(page, '/explore', { ...scope(batch), signal: 'logs' });
      const observed = new URL(page.url()).searchParams.get('servicesReturnTo');
      expect(observed).toContain('/observability/services?');
      const target = new URL(observed!, page.url());
      for (const [k, v] of Object.entries(scope(batch))) expect(target.searchParams.get(k)).toBe(v);
      await button(page, 'Back to services').click();
      try {
        await expect(dialog).toBeVisible();
      } finally {
        const current = new URL(page.url());
        page.off('framenavigated', track);
        evidence(tag + '-logs-return', { observed, landed: current.pathname + current.search, transitions });
        await capture(page, tag + '-logs-return');
      }
      expect(transitions).toEqual(['/explore', '/observability/services']);
      location(page, '/observability/services', scope(batch));
    });
    await test.step('Verify graph direction, workload IDs, failed edge and return link in the affected environment', () =>
      inspectMap(page, batch, false));
    await test.step('Check that the other deployment does not inherit a failed call', () =>
      inspectMap(page, batch, true));
    if (!calls) throw new Error('Missing caller observations');
    await inspectPages(page, calls);
  }
);

type Red = {
  state: string;
  window: { start: number; end: number };
  identity: Record<string, string>;
  summary: Counts;
  series: (Counts & { timestamp: number })[];
};

async function inspectRegisteredService(page: Page, batch: Purchase, entity: number) {
  const query = new URLSearchParams({
    ...range(batch),
    focusEntityId: String(entity),
    sourceKind: 'otlp-trace-call',
    depth: '2'
  });
  const links = page.getByRole('navigation', { name: 'Query signals' });
  const count = (label: string) => page.locator('dt').filter({ hasText: label }).locator('..').locator('dd');
  async function selectNode() {
    const response = await exchange(page, 'POST', observation + '/map/profiles', () =>
      page.goto('/topology?' + query.toString())
    );
    const profile = await responseData<{ services: Pick<Red, 'identity' | 'summary'>[] }>(response);
    await button(page, batch.checkout).last().click();
    return profile.services.filter(row => row.identity.entityId === String(entity));
  }

  // Registration links a logical service. Both deployments reported the same service name and namespace.
  expect(await selectNode()).toHaveLength(0);
  await expect(count('Observed requests')).toHaveText('—');
  await expect(links).toHaveCount(0);
  await capture(page, batch.checkout + '-unassigned');

  await page.goto('/entities/' + entity);
  await page.getByRole('tab', { name: 'Resource information' }).click();
  await button(page, 'Edit').click();
  await button(page, 'Deployment').click();
  const environment = page.getByRole('combobox', { name: 'Environment', exact: true });
  await expect(environment).toHaveValue('');
  await environment.fill(batch.primary);
  await environment.press('Tab');
  await capture(page, batch.checkout + '-deployment');
  const saved = await exchange(page, 'PUT', '/api/entities/' + entity + '/management', () =>
    button(page, 'Save').click()
  );
  await responseData(saved);
  await expect(button(page, 'Save')).toHaveCount(0);
  const rows = await selectNode();
  expect(rows).toHaveLength(1);
  const selected = rows[0];
  expect(selected?.identity).toMatchObject({
    serviceName: batch.checkout,
    serviceNamespace: batch.namespace,
    deploymentEnvironment: batch.primary
  });
  expect(selected?.summary).toMatchObject({ requestCount: 5, errorCount: 1 });
  await expect(links.getByRole('link')).toHaveCount(3);
  for (const [label, value] of [
    ['Observed requests', '5'],
    ['Error requests', '1']
  ] as const) {
    await expect(count(label)).toHaveText(value);
  }
  await capture(page, batch.checkout + '-focused');
  const destinations: string[] = [];
  for (const name of ['Traces', 'Logs', 'Metrics']) {
    await links.getByRole('link', { name, exact: true }).click();
    await page.waitForURL('**/explore?**');
    const params = location(page, '/explore', { ...scope(batch), signal: name.toLowerCase() });
    destinations.push('/explore?' + params.toString());
    await page.goBack();
    await expect(links).toBeVisible();
    location(page, '/topology', { ...range(batch), focusEntityId: String(entity), nodeId: String(entity) });
  }
  evidence(batch.checkout + '-focused', { identity: selected?.identity, summary: selected?.summary, destinations });
}

test(
  'Service catalog • register after discovery, then verify entity-bound traffic',
  { tag: '@resource-scope' },
  async ({ page, tag }) => {
    test.setTimeout(290_000);
    let entity = 0;
    const batch = await purchase(page, tag, async first =>
      test.step('Register the observed service and read back its entity ID before the second workload', async () => {
        const directory = await page.context().newPage();
        try {
          await directory.goto(listPath(first));
          await button(row(directory, first), tag).click();
          const register = button(directory, 'Register service');
          const raw = await exchange(directory, 'POST', observation + '/register', () => register.click());
          const id = await responseData<number>(raw);
          expect(Number.isSafeInteger(id)).toBe(true);
          expect(id).toBeGreaterThan(0);
          await expect(button(directory, 'Open resource details')).toBeVisible();
          const saved = await api<{ entity: { entity: Record<string, unknown> } }>(
            directory,
            '/api/entities/' + id + '/detail'
          );
          expect(saved.entity.entity).toMatchObject({
            id,
            type: 'service',
            displayName: tag,
            namespace: first.namespace
          });
          await capture(directory, tag + '-registered');
          entity = id;
          return id;
        } finally {
          await directory.close();
        }
      })
    );
    const context = { ...scope(batch), entityId: String(entity) };
    await test.step('Follow the exact deployment to resource details and compare its five raw traces', async () => {
      await page.goto(listPath(batch));
      await button(row(page, batch), tag).click();
      await expect(button(page, 'Open resource details')).toBeVisible();
      location(page, '/observability/services', context);
      const response = await exchange(page, 'GET', '/api/traces/list', () =>
        button(page, 'Open resource details').click()
      );
      const result = await responseData<{ totalElements: number; content: { traceId: string }[] }>(response);
      expect(result.totalElements).toBe(5);
      expect(result.content.map(v => v.traceId).sort()).toEqual(
        batch.records
          .filter(x => x.environment === batch.primary)
          .map(x => x.traceId)
          .sort()
      );
      location(page, '/entities/' + entity, { ...scope(batch), deployment: 'observed' });
      await page.getByRole('tab', { name: 'Operational evidence' }).click();
      await expect(page.getByRole('tabpanel')).toContainText(batch.storefront);
      await capture(page, tag + '-resources');
      await button(page, 'Back').click();
      await expect(button(page, 'Open resource details')).toBeVisible();
      location(page, '/observability/services', context);
    });
    await test.step('Evaluate the full minute buckets for the second workload and compare with the registered resource', async () => {
      const from = Math.floor(batch.start / 60_000) * 60_000;
      const until = (Math.floor(batch.end / 60_000) + 1) * 60_000;
      const query = new URLSearchParams({ ...scope(batch), start: String(from), end: String(until) });
      const path = '/api/entities/' + entity + '/signals/red?' + query.toString();
      const expected = { requestCount: 5, errorCount: 1, errorRate: 0.2 };
      await expect
        .poll(async () => (await api<Red>(page, path)).summary, { timeout: 100_000, intervals: [700, 1400, 3000] })
        .toMatchObject(expected);
      const data = await api<Red>(page, path);
      expect(data).toMatchObject({
        state: 'ready',
        source: 'greptime_flow',
        resolutionSeconds: 60,
        window: { start: from, end: until },
        identity: {
          entityId: String(entity),
          serviceName: batch.checkout,
          serviceNamespace: batch.namespace,
          deploymentEnvironment: batch.primary
        },
        summary: expected
      });
      expect(data.series.reduce((sum, v) => sum + v.requestCount, 0)).toBe(5);
      expect(data.series.reduce((sum, v) => sum + v.errorCount, 0)).toBe(1);
      for (const sample of data.series) {
        expect(sample.timestamp % 60000).toBe(0);
        expect(sample.timestamp).toBeGreaterThanOrEqual(from);
        expect(sample.timestamp).toBeLessThan(until);
      }
      evidence(tag + '-rollups', data);
      await page.goto('/entities/' + entity + '?deployment=observed&' + query.toString());
      await expect(page.locator('#entity-overview')).toContainText('60 s rollups');
      await expect(page.locator('#entity-overview')).toContainText('20%');
      await capture(page, tag + '-rollups');
    });
    await test.step('Inspect the registered node and open its scoped signals', () =>
      inspectRegisteredService(page, batch, entity));
  }
);
