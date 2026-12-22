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
import { installMissingSpan } from './production-workbench-layout-fixtures';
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

for (const via of ['trace', 'log'] as const) {
  test(
    'recovers an unavailable Span from a ' + via + ' without losing the window or the return address',
    async ({ page }) => {
      const missing = await prepareVisualPage(page, 'explore-logs', 'en-US');
      await installMissingSpan(page);
      const traceId = '0123456789abcdef0123456789abcdef';
      const range = 'timeRange=last-30m&start=1796637600000&end=1796639400000&timeZone=UTC';
      const origin =
        '/explore?signal=logs&timeRange=last-30m&searchSyntax=structured-v1&start=1796637600000&end=1796639400000&timeZone=UTC';
      const anchor =
        via === 'log' ? 'logRecordUid=controlled-log-event' : 'traceId=' + traceId + '&spanId=1000000000000008';
      const source = via === 'log' ? origin : '/explore?signal=traces&' + range;
      await page.goto(source + '&' + anchor + '&returnTo=' + encodeURIComponent(origin));
      const recover = page.getByRole('button', { name: 'View trace by ID', exact: true });
      await expect(recover).toBeEnabled();
      expect(new URL(page.url()).searchParams.get('returnTo')).toBe(origin);
      const request = page.waitForRequest(r => {
        const url = new URL(r.url());
        return url.pathname === '/api/traces/' + traceId && !url.searchParams.has('spanId');
      });
      await recover.press('Enter');
      const params = new URL((await request).url()).searchParams;
      expect(params.get('start')).toBe('1796637600000');
      expect(params.get('end')).toBe('1796639400000');
      await expect(page.locator('[data-hertzbeat-gantt]')).toBeVisible();
      const path = new URL(page.url()).searchParams;
      expect(path.get('traceId')).toBe(traceId);
      expect(path.get('returnTo')).toBe(origin);
      expect(path.has('spanId')).toBe(false);
      expect(path.has('logRecordUid')).toBe(false);
      await page.getByRole('button', { name: 'Back to results', exact: true }).click();
      await readyVisualPage(page, 'explore-logs');
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(
        Object.fromEntries(new URL(origin, page.url()).searchParams)
      );
      expect([...missing]).toEqual([]);
    }
  );
}
