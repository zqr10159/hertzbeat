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
import { installVisualFixtures } from './visual-fixtures';
import { responseGate } from './visual-interactions';

for (const saved of [null, 'unsupported', 'blocked', 'default', 'dark', 'compact'] as const) {
  test('pre-paint theme agrees with runtime for ' + String(saved), async ({ page }) => {
    await installVisualFixtures(page, 'monitors');
    await page.addInitScript(value => {
      localStorage.setItem('hertzbeat.locale', 'en-US');
      if (value === 'blocked') {
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('Storage disabled', 'SecurityError');
          }
        });
      } else if (value !== null) localStorage.setItem('hertzbeat.theme', value);
    }, saved);
    const gate = responseGate();
    await page.route('**/*', async route => {
      if (['script', 'stylesheet'].includes(route.request().resourceType())) await gate.pending;
      await route.fallback();
    });
    const theme = saved === 'default' || saved === 'compact' ? saved : 'dark';
    const root = page.locator('html');
    const check = async () => {
      await expect(root).toHaveAttribute('data-theme', theme);
      await expect(root).toHaveCSS('background-color', theme === 'default' ? 'rgb(245, 246, 248)' : 'rgb(13, 15, 20)');
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
        'content',
        theme === 'default' ? '#f5f6f8' : '#0d0f14'
      );
    };
    try {
      await page.goto('/monitors', { waitUntil: 'commit' });
      await page.locator('#root').waitFor({ state: 'attached' });
      await expect(page.locator('#root')).toBeEmpty();
      await check();
    } finally {
      gate.release();
    }
    await expect(page.getByRole('search')).toBeVisible();
    await check();
  });
}
