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
import { prepareVisualPage, readyVisualPage } from './visual-page';

for (const throughTrace of [false, true]) {
  test(
    'restores a log record after ' + (throughTrace ? 'investigating its trace' : 'reading its details'),
    async ({ page }) => {
      const missing = await prepareVisualPage(page, 'explore-logs', 'en-US');
      await page.goto(
        '/explore?signal=logs&timeRange=last-30m&start=1796637600000&end=1796639400000&timeZone=UTC&searchSyntax=structured-v1'
      );
      await readyVisualPage(page, 'explore-logs');
      const row = page
        .locator('[data-log-index="0"]')
        .filter({ hasText: 'Controlled log detail spacing evidence' })
        .first();
      await expect(row).toBeVisible();
      const list = page.url();
      await row.press('Enter');
      await page.getByRole('button', { name: 'Investigate', exact: true }).click();
      await expect(page).toHaveURL(/logRecordUid=controlled-log-event/);
      const focusTrace = page.getByRole('button', { name: 'Focus trace', exact: true });
      await expect(focusTrace).toBeEnabled();
      if (throughTrace) {
        await focusTrace.click();
        await expect(page).toHaveURL(/signal=traces/);
        await expect(page.locator('[data-hertzbeat-gantt]')).toBeVisible();
        await expect(page.locator('[data-trace-selected-identity]')).toContainText('1000000000000008');
      }
      await page.getByRole('button', { name: 'Back to results', exact: true }).click();
      await expect(page).toHaveURL(list);
      await expect(row).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: 'Log details' })).toContainText(
        'Controlled log detail spacing evidence'
      );
      expect([...missing]).toEqual([]);
    }
  );
}
