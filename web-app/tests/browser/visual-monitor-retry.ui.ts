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

import { expect, test } from '@playwright/test';
import { prepareVisualPage } from './visual-page';

for (const width of [1331, 390]) {
  test('retry keeps other monitor groups intact at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await prepareVisualPage(page, 'monitor-detail', 'en-US');
    let summary = 0,
      network = 0,
      catalog = 0;
    await page.route('**/api/apps/website/define*', async route => {
      if (++catalog === 1) return route.fulfill({ status: 503, json: { code: 15, data: null } });
      await route.fallback();
    });
    await page.route('**/api/monitor/7/metrics/*', async route => {
      if (new URL(route.request().url()).pathname.endsWith('/summary')) {
        if (++summary === 1) return route.fulfill({ status: 503, json: { code: 15, data: null } });
      } else network++;
      await route.fallback();
    });
    await page.goto('/monitors/7?history=30m&returnTo=%2Fmonitors%3Fsearch%3Dcheckout');
    const header = page.locator('[data-hb-operational-page-header]');
    await expect(header.getByText('Available', { exact: true })).toBeVisible();
    await expect(header.getByRole('heading', { name: 'Example', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    expect([summary, network, catalog]).toEqual([0, 0, 1]);
    await retry.press('Enter');
    const failed = page.locator('[data-monitor-group=summary]');
    const other = page.locator('[data-monitor-group=network]');
    const button = failed.getByRole('button', { name: 'Retry', exact: true });
    await expect(button).toBeVisible();
    await expect(other).toContainText('27');
    expect([summary, network, catalog]).toEqual([1, 1, 2]);
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport();
    await button.press('Enter');
    await expect(failed).toContainText('27');
    await expect(button).toHaveCount(0);
    await expect(other).toContainText('27');
    expect([summary, network, catalog]).toEqual([2, 1, 2]);
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/monitors?search=checkout');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
}

test('cancel monitor edit returns to the original search without sending a write', async ({ page }) => {
  await prepareVisualPage(page, 'monitor-edit', 'en-US');
  const writes: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/monitor') && request.method() !== 'GET') writes.push(request.method());
  });
  const target = '/monitors?search=checkout';
  await page.goto('/monitors/7/edit?returnTo=' + encodeURIComponent(target));
  await page.getByRole('button', { name: 'Cancel', exact: true }).first().press('Enter');
  await expect(page).toHaveURL(url => url.pathname === '/monitors' && url.searchParams.get('search') === 'checkout');
  expect(writes).toEqual([]);
});

test('a non-admin session cannot open monitoring details or reach metric operations', async ({ page }) => {
  await prepareVisualPage(page, 'monitor-detail', 'en-US');
  const requests: string[] = [];
  const readSession = page.waitForResponse(response => new URL(response.url()).pathname === '/api/ui/session');
  await page.route(/\/api\/ui\/session(?:\/refresh)?(?:\?|$)/u, route =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          authenticated: true,
          username: 'reader',
          roles: ['guest'],
          workspaceId: 'default',
          expiresAt: null
        },
        msg: null
      }
    })
  );
  page.on('request', request => {
    if (/^\/api\/(?:monitor|metrics)(?:\/|$)/u.test(new URL(request.url()).pathname)) requests.push(request.method());
  });
  await page.goto('/monitors/7');
  expect(await (await readSession).json()).toMatchObject({ data: { roles: ['guest'] } });
  await expect(page).toHaveURL(/\/passport\/login(?:\?|$)/u);
  await expect(page.locator('[data-monitor-group]')).toHaveCount(0);
  expect(requests).toEqual([]);
});
