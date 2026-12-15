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
import { expect, test, type Locator, type Page } from '@playwright/test';
import { topology } from '../../src/assets/i18n/en-us.json';
import { installBackendContract } from './production-browser-support';
import { waitForTopologyPanel } from './release/topology-controls';

const total = 1501;
const labels = topology.pagination;
const metric = {
  requestRatePerSecond: null,
  requestCount: null,
  errorRate: null,
  errorCount: null,
  latencyP95Ms: null,
  latencyAvgMs: null
};

// Only the server page is simulated. Use the production router, table, query cache and controls.
function graph(pageIndex: number, pageSize: number) {
  const start = pageIndex * pageSize;
  const count = Math.min(pageSize, total - start);
  const nodes = Array.from({ length: count + 1 }, (_, i) => {
    const entityId = i ? start + i + 1 : 1;
    return {
      id: String(entityId),
      entityId,
      entityName: i ? 'service-' + (entityId - 1) : 'checkout',
      entityType: 'service',
      namespace: 'commerce',
      environment: 'production',
      health: 'healthy',
      focus: i === 0,
      evidenceBadges: [],
      redMetrics: metric
    };
  });
  const edges = nodes.slice(1).map(node => ({
    id: 'edge-' + node.id,
    relationId: node.entityId,
    sourceNodeId: '1',
    targetNodeId: node.id,
    sourceEntityId: 1,
    targetEntityId: node.entityId,
    targetRef: null,
    sampleTraceId: null,
    sampleSpanId: null,
    firstSeen: null,
    lastSeen: null,
    relationType: 'calls',
    relationSource: 'entity-relation',
    status: 'observed',
    score: null,
    evidenceBadges: [],
    redMetrics: metric
  }));
  return {
    apiBacked: true,
    focusEntityId: 1,
    depth: 1,
    partial: true,
    partialReasons: ['edge_page'],
    edgePage: { pageIndex, pageSize, totalElements: total, hasNext: start + count < total },
    sourceKinds: ['entity-relation'],
    nodes,
    edges,
    impactTimeline: []
  };
}

async function reveal(page: Page) {
  const toggle = page.getByRole('button', { name: topology.table.toggle, exact: true });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await waitForTopologyPanel(toggle);
}

async function fits(control: Locator, width: number) {
  await expect(control).toBeVisible();
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 0.99 });
  const box = await control.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  expect(box!.height).toBeLessThan(40);
}

for (const width of [390, 1440]) {
  test('topology can page through 1,501 edges and change page size at ' + width + 'px', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await installBackendContract(page, { setupComplete: true, authenticated: true });
    const requests: URLSearchParams[] = [];
    await page.route(
      url => url.pathname === '/api/topology',
      async route => {
        const params = new URL(route.request().url()).searchParams;
        requests.push(params);
        const pageIndex = Number(params.get('pageIndex'));
        const pageSize = Number(params.get('pageSize'));
        await route.fulfill({ json: { code: 0, data: graph(pageIndex, pageSize), msg: null } });
      }
    );
    await page.setViewportSize({ width, height: 844 });
    const scope = {
      environment: 'production',
      start: '1787040000000',
      end: '1787043600000',
      depth: '1',
      focusEntityId: '1'
    };
    const start = new URLSearchParams({ ...scope, pageIndex: '59', pageSize: '25' });
    await page.goto('/topology?' + start.toString());
    const previous = page.getByRole('button', { name: labels.previous, exact: true });
    const next = page.getByRole('button', { name: labels.next, exact: true });
    const size = page.getByRole('combobox', { name: labels.pageSize, exact: true });
    const count = page.getByText(labels.total.replace('{{total}}', String(total)), { exact: true });
    async function verify(index: number, n: number) {
      await reveal(page);
      const current = page.getByText(labels.page.replace('{{page}}', String(index + 1)), { exact: true });
      await expect(current).toBeVisible();
      const target = { ...scope, pageIndex: String(index), pageSize: String(n) };
      const request = requests.findLast(p => p.get('pageIndex') === String(index) && p.get('pageSize') === String(n));
      expect(request).toBeDefined();
      for (const params of [new URL(page.url()).searchParams, request!]) {
        for (const [key, value] of Object.entries(target)) expect(params.getAll(key), key).toEqual([value]);
      }
      const edges = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Edge', exact: true }) });
      await expect(edges).toHaveCount(Math.min(total - index * n, n));
      await expect(edges.getByRole('cell', { name: 'service-' + (index * n + 1), exact: true })).toBeVisible();
      for (const control of [previous, current, count, next, size]) await fits(control, width);
    }
    await verify(59, 25);
    await expect(next).toBeEnabled();
    await next.click();
    await verify(60, 25);
    await expect(next).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath('topology-last-' + width + '.png') });
    await previous.click();
    await verify(59, 25);
    await size.press('Enter');
    await expect(size).toHaveAttribute('aria-expanded', 'true');
    await size.press('ArrowDown');
    await size.press('Enter');
    await verify(0, 50);
    await expect(previous).toBeDisabled();
    await expect(next).toBeEnabled();
    await page.reload();
    await verify(0, 50);
    await page.screenshot({ path: testInfo.outputPath('topology-resized-' + width + '.png') });
  });
}
