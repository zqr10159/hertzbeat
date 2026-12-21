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

import { expect, test, type Page } from '@playwright/test';
import { prepareVisualPage, readyVisualPage } from './visual-page';
import { configurationBodies } from './visual-configuration-fixtures';

for (const width of [390, 1331]) {
  test('keyboard handoff from service bindings restores the selected filters at ' + width + 'px', async ({ page }) => {
    const missing = await prepareVisualPage(page, 'entity-detail', 'en-US');
    await page.setViewportSize({ width, height: 901 });
    const { writes } = await installServiceRecord(page);
    const origin = '/entities/7?monitorApp=website&monitorStatus=3#entity-monitors';
    await page.goto(origin);
    await readyVisualPage(page, 'entity-detail');
    const section = page.locator('#entity-monitors');
    const create = section.getByRole('link', { name: 'Create monitor' });
    await expect(create).toBeVisible();
    await create.focus();
    await expect(create).toBeFocused();
    await create.press('Enter');
    const picker = page.getByRole('dialog');
    await picker.getByRole('button', { name: 'Website', exact: true }).press('Enter');
    const main = page.getByRole('main');
    await expect(main.locator('input[value="service.name"]')).toBeVisible();
    await expect(main.locator('input[value="checkout"]')).toBeEditable();
    await expect(main.getByPlaceholder('example.test')).toHaveValue('');
    await main.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
    await expect(section).toBeFocused();
    await expect(create).toBeInViewport();
    const { pathname, search, hash } = new URL(page.url());
    expect(pathname + search + hash).toBe(origin);
    expect(writes).toEqual([]);
    expect([...missing]).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  });
}

async function installServiceRecord(page: Page) {
  const fixture = configurationBodies['/api/entities/7/detail'] as { entity: Record<string, unknown> };
  const identity = { identityType: 'manual', identityKey: 'service.name', identityValue: 'checkout' };
  await page.route('**/api/i18n/en-US', r => r.fulfill({ json: { code: 0, data: {} } }));
  const writes: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/monitor'))
      writes.push(request.url());
  });
  await page.route('**/api/entities/7/detail', r =>
    r.fulfill({ json: { code: 0, data: { ...fixture, entity: { ...fixture.entity, identities: [identity] } } } })
  );
  await page.route('**/api/apps/hierarchy?*', r =>
    r.fulfill({ json: { code: 0, data: [{ category: 'http', value: 'website', label: 'Website' }] } })
  );
  return { writes, entity: fixture.entity.entity };
}

test('a filtered catalog round trip retains its page, service identity and time zone after cancelling creation', async ({
  page
}) => {
  await prepareVisualPage(page, 'entities', 'en-US');
  const { writes, entity } = await installServiceRecord(page);
  await page.route('**/api/entities?*', route =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          pageIndex: 2,
          pageSize: 10,
          totalElements: 21,
          content: [{ entity, identityCount: 1, monitorCount: 0, relationCount: 0, activeAlertCount: 0 }]
        }
      }
    })
  );
  const time = { start: '1796637600000', end: '1796639400000', timeZone: 'Asia/Seoul' };
  const search = new URLSearchParams({
    ...time,
    search: 'checkout',
    type: 'service',
    environment: 'prod',
    pageIndex: '2'
  });
  await page.goto('/entities?' + search.toString());
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Checkout', exact: true }).press('Enter');
  const bindings = page.locator('#entity-monitors');
  await bindings.getByRole('link', { name: 'Create monitor' }).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Website', exact: true }).press('Enter');
  await expect(main.locator('input[value="checkout"]')).toBeEditable();
  await main.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await expect(bindings).toBeFocused();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(time);
  await main.getByRole('button', { name: 'Back', exact: true }).press('Enter');
  await expect(main.getByRole('button', { name: 'Checkout', exact: true })).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(Object.fromEntries(search));
  expect(writes).toEqual([]);
});
