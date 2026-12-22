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

import { expect, test, type Page, type Locator } from '@playwright/test';
import { prepareVisualPage } from './visual-page';

const window = { start: 1796637600000, end: 1796639400000 };
const directory = '/observability/services?start=' + window.start + '&end=' + window.end + '&timeZone=UTC';
const serviceName = 'checkout';
function record(id: number) {
  return {
    entity: { id, name: 'catalog-' + id, type: 'service', displayName: serviceName, environment: 'catalog-default' },
    identityCount: 1,
    monitorCount: 0,
    relationCount: 0,
    activeAlertCount: 0
  };
}
function row(id: number) {
  const identity = {
    workspaceId: 'default',
    entityId: String(id),
    entityType: 'service',
    serviceName,
    serviceNamespace: 'shop-' + id,
    deploymentEnvironment: id === 11 ? null : 'stage'
  };
  const summary = {
    requestCount: 100 + id,
    errorCount: 0,
    errorRate: 0,
    requestRatePerSecond: 1,
    latencyAverageMs: null,
    latencyP95Ms: null
  };
  return { entity: record(id), identity, summary, state: 'ready' };
}

async function directoryFixture(page: Page) {
  await prepareVisualPage(page, 'entities', 'en-US');
  const reads: string[] = [];
  await page.route('**/api/entities/services/red?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const sort = params.get('sort'),
      order = params.get('order'),
      pageIndex = Number(params.get('pageIndex'));
    reads.push([sort, order, pageIndex].join(':'));
    const rows = Array.from({ length: 11 }, (_, i) => row(i + 1));
    if (sort === 'requestCount' && order === 'desc') rows.reverse();
    const data = {
      state: 'ready',
      candidateLimit: 500,
      totalElements: rows.length,
      pageIndex,
      pageSize: 10,
      sort,
      order,
      window,
      source: 'greptime_flow',
      population: 'observed_server_spans',
      resolutionSeconds: 60,
      content: rows.slice(pageIndex * 10, (pageIndex + 1) * 10)
    };
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.route('**/api/entities?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const data = { pageIndex: 0, pageSize: Number(params.get('pageSize')), totalElements: 1, content: [record(7)] };
    return route.fulfill({ json: { code: 0, data } });
  });
  return reads;
}

function heading(page: Page, name: string) {
  return page.getByRole('main').getByRole('columnheader', { name, exact: true });
}
const width = (element: Locator) => element.evaluate(el => el.getBoundingClientRect().width);

for (const view of ['performance', 'registered']) {
  test(
    'keeps the service width while resizing, cancelling, moving and resetting ' + view + ' fields',
    async ({ page }) => {
      const reads = await directoryFixture(page);
      await page.setViewportSize({ width: 1680, height: 950 });
      await page.goto(directory + '&view=' + view);
      const identity = heading(page, 'Service');
      const name = view === 'performance' ? 'Observed requests' : 'Environment';
      const field = heading(page, name);
      const edge = field.getByRole('separator');
      const grip = field.getByRole('button', { name, exact: true });
      await expect(field).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const pinned = await width(identity);
      const original = await width(field);
      const checkWidth = async (delta: number) => {
        await expect.poll(async () => Math.abs((await width(identity)) - pinned)).toBeLessThanOrEqual(1);
        await expect.poll(async () => Math.abs((await width(field)) - original - delta)).toBeLessThanOrEqual(1);
      };
      await edge.press('ArrowLeft');
      await checkWidth(-16);
      await edge.press('ArrowRight');
      await edge.press('ArrowRight');
      await checkWidth(16);
      const box = await edge.boundingBox();
      if (!box) throw new Error('Missing column resize control');
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 50, y, { steps: 5 });
      await expect(edge).toHaveAttribute('aria-valuenow', String(Math.round(original + 66)));
      await checkWidth(66);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await checkWidth(16);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 32, y, { steps: 4 });
      await page.mouse.up();
      await checkWidth(48);
      await edge.press('Home');
      await expect(edge).toHaveAttribute('aria-valuenow', '64');
      await checkWidth(64 - original);
      await edge.press('End');
      await expect(edge).toHaveAttribute('aria-valuenow', '560');
      await checkWidth(560 - original);
      await grip.click();
      await page.getByRole('menuitem', { name: 'Reset columns' }).click();
      await checkWidth(0);
      const left = await field.evaluate(el => el.getBoundingClientRect().left);
      await grip.click();
      await page.getByRole('menuitem', { name: 'Move ' + name + ' right' }).click();
      await expect(grip).toBeFocused();
      expect(await field.evaluate(el => el.getBoundingClientRect().left)).toBeGreaterThan(left);
      await grip.click();
      await page.getByRole('menuitem', { name: 'Reset columns' }).click();
      await checkWidth(0);
      expect(await field.evaluate(el => el.getBoundingClientRect().left)).toBeCloseTo(left, 0);
      const target = heading(page, view === 'performance' ? 'Error requests' : 'Catalog source');
      const targetWidth = await width(target);
      await grip.dragTo(target, { targetPosition: { x: targetWidth - 12, y: 12 } });
      await expect.poll(() => field.evaluate(el => el.getBoundingClientRect().left)).toBeGreaterThan(left);
      await grip.press('ArrowLeft');
      await expect(grip).toBeFocused();
      expect(await field.evaluate(el => el.getBoundingClientRect().left)).toBeCloseTo(left, 0);
      expect(reads).toEqual(view === 'performance' ? ['errorCount:desc:0'] : []);
    }
  );
}

for (const width of [1331, 390]) {
  test('sorts service deployments on the server and resets the page at ' + width + 'px', async ({ page }) => {
    const reads = await directoryFixture(page);
    await page.setViewportSize({ width, height: 901 });
    await page.goto(directory + '&pageIndex=1');
    const main = page.getByRole('main');
    await expect(main.getByText('shop-11', { exact: true })).toBeVisible();
    await expect(main.getByText('catalog-default', { exact: true })).toHaveCount(0);
    await expect(main.getByText('All environments', { exact: true })).toBeVisible();
    await expect(heading(page, 'Error requests')).toHaveAttribute('aria-sort', 'descending');
    if (width === 390) await main.getByRole('button', { name: 'All columns' }).click();
    const requests = heading(page, 'Observed requests');
    await requests.click();
    await expect(requests).toHaveAttribute('aria-sort', 'descending');
    await expect(main.getByRole('row').nth(1)).toContainText('shop-11');
    expect(new URL(page.url()).searchParams.has('pageIndex')).toBe(false);
    await requests.press('Enter');
    await expect(requests).toHaveAttribute('aria-sort', 'ascending');
    await expect(main.getByRole('row').nth(1)).toContainText('shop-1');
    await main.getByTitle('2', { exact: true }).click();
    await expect(main.getByText('shop-11', { exact: true })).toBeVisible();
    expect(reads).toEqual(['errorCount:desc:1', 'requestCount:desc:0', 'requestCount:asc:0', 'requestCount:asc:1']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
