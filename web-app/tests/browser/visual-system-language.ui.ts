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

import { expect, test } from '@playwright/test';
import { chooseOption } from './release/choose-option';
import { installVisualFixtures } from './visual-fixtures';

test.use({ locale: 'zh-CN' });

const settings = '/settings/system';
const config = '**/api/config/system';

test('keeps the actual interface, the server draft and each saved language independent', async ({ page }) => {
  await installVisualFixtures(page, 'system-settings');
  const writes: unknown[] = [];
  let server: unknown = { locale: 'en_US', timeZoneId: 'UTC', theme: 'light-ops' };
  await page.route(config, async route => {
    if (route.request().method() === 'POST') {
      server = route.request().postDataJSON();
      writes.push(server);
    }
    await route.fulfill({ json: { code: 0, data: server, msg: null } });
  });

  await page.goto('/dashboard');
  await expect(page.getByRole('button', { name: '用户操作' })).toBeVisible();
  await expect(page.getByRole('button', { name: '切换语言' })).toHaveCount(0);
  await page.getByRole('button', { name: '用户操作' }).click();
  await page.getByRole('menuitem', { name: /系统设置/ }).click();
  await expect(page).toHaveURL(settings);
  const control = (name: string) => page.getByRole('combobox', { name, exact: true });
  const selected = (name: string) =>
    page
      .locator('.ant-select')
      .filter({ has: control(name) })
      .locator('.ant-select-selection-item');
  await expect(selected('界面语言')).toHaveText('简体中文');
  await expect(selected('服务端语言')).toHaveText('English');
  await chooseOption(page, control('服务端语言'), '简体中文');
  await expect(selected('服务端语言')).toHaveText('简体中文');
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
  await chooseOption(page, control('界面语言'), 'English');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(selected('Interface language')).toHaveText('English');
  await expect(selected('Server language')).toHaveText('Simplified Chinese');
  expect(writes).toEqual([]);

  await Promise.all([
    page.waitForEvent('framenavigated', frame => frame === page.mainFrame()),
    page.getByRole('button', { name: 'Save', exact: true }).click()
  ]);
  await expect(selected('Server language')).toHaveText('Simplified Chinese');
  await expect(selected('Interface language')).toHaveText('English');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  expect(writes).toEqual([{ locale: 'zh_CN', timeZoneId: 'UTC', theme: 'light-ops' }]);
});

test('allows a local language change without access to the server settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installVisualFixtures(page, 'system-settings');
  const methods: string[] = [];
  await page.route(config, async route => {
    methods.push(route.request().method());
    await route.fulfill({ status: 403, json: { code: 403, msg: 'Forbidden' } });
  });
  await page.goto(settings);
  await expect(page.getByText('当前账号无权读取系统设置。')).toBeVisible();
  await chooseOption(page, page.getByRole('combobox', { name: '界面语言' }), 'English');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Interface language' })).toBeEnabled();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.getByText('Your account does not have permission to read system settings.')).toBeVisible();
  expect(methods.length).toBeGreaterThanOrEqual(2);
  expect([...new Set(methods)]).toEqual(['GET']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
