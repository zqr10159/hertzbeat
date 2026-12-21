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
import { prepareVisualPage } from './visual-page';

const traceId = '0123456789abcdef0123456789abcdef';
const singleSpan = 'fedcba9876543210fedcba9876543210';

async function openTrace(page: Page, id: string, locale: string) {
  const missing = await prepareVisualPage(page, 'explore-traces', locale);
  const query = new URLSearchParams({
    signal: 'traces',
    timeRange: 'last-30m',
    start: '1796637600000',
    end: '1796639400000',
    timeZone: 'UTC',
    traceId: id
  });
  await page.goto('/explore?' + query.toString());
  const gantt = page.locator('[data-hertzbeat-gantt]');
  await expect(gantt).toBeVisible();
  await expect(gantt).toContainText('checkout/ingress');
  expect([...missing]).toEqual([]);
  return gantt;
}

for (const id of [singleSpan, traceId]) {
  test('trace-only navigation renders the root of ' + id, async ({ page }) => {
    const gantt = await openTrace(page, id, 'en-US');
    await expect(gantt.getByRole('button', { name: /checkout\/ingress/, pressed: true })).toBeVisible();
  });
}
