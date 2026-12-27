/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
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

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Request } from '@playwright/test';
import { installBackendContract } from './production-browser-support';

const anchor = 1_784_250_060_000;
const name = 'Checkout latency in the canary environment';
const labels = { alertname: name, 'service.name': 'checkout', severity: 'critical' };
const firing = {
  id: 11,
  labels: { ...labels, instance: 'checkout-1' },
  annotations: null,
  content: 'Checkout latency is above 500 ms.',
  status: 'firing',
  triggerTimes: 1,
  activeAt: anchor,
  startAt: anchor - 60_000,
  endAt: null
};

async function openAlerts(page: Page, grouped: boolean) {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  const other = { ...firing, id: 12, activeAt: null, labels: { ...labels, instance: 'checkout-2' } };
  const group = {
    id: 7,
    status: 'firing',
    groupLabels: null,
    commonLabels: labels,
    commonAnnotations: { summary: firing.content },
    alerts: grouped ? [firing, other] : [firing],
    alertFingerprints: null,
    gmtUpdate: '2026-07-17 08:09:10'
  };
  const data = { content: [group], totalElements: 1, pageIndex: 0, pageSize: 8 };
  await page.route('**/api/alerts/group?*', route => route.fulfill({ json: { code: 0, data, msg: null } }));
  await page.goto('/alerts?status=firing');
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

async function checkAlertTable(page: Page) {
  const result = await new AxeBuilder({ page }).include('[data-alert-workbench]').analyze();
  expect(
    result.violations.flatMap(rule => rule.nodes.map(node => [rule.id, node.target, node.failureSummary]))
  ).toEqual([]);
}

for (const width of [360, 1360]) {
  test(
    'alert center exposes a named single investigation and a deliberate group choice at ' + width,
    async ({ page }) => {
      const theme = width === 360 ? 'default' : 'dark';
      await page.addInitScript(mode => localStorage.setItem('hertzbeat.theme', mode), theme);
      await page.setViewportSize({ width, height: 920 });
      await openAlerts(page, false);
      const main = page.locator('main');
      await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(main.getByRole('checkbox', { name: name + ' (#7)' })).toBeAttached();
      const direct = main.getByRole('link', { name: name + ' · Investigate', exact: true });
      await expect(direct).toBeVisible();
      await expect(direct).toHaveAttribute('href', /pageIndex%3D0%26pageSize%3D8/u);
      const target = new URL((await direct.getAttribute('href'))!, page.url());
      expect(target.pathname).toBe('/alerts/11/investigate');
      expect(target.searchParams.get('start')).toBe(String(anchor - 3_600_000));
      expect(target.searchParams.get('returnTo')).toContain('status=firing');
      if (width === 360) {
        const title = main.getByText(name, { exact: true });
        expect(await title.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
        await expect(main.getByText('CRITICAL', { exact: true }).last()).toBeVisible();
        await expect(main.getByText('2026-07-17 08:09:10', { exact: true })).toBeVisible();
      }
      await direct.hover();
      await checkAlertTable(page);
      const documents: string[] = [];
      const record = (request: Request) => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url());
      };
      page.on('request', record);
      await direct.press('Enter');
      await expect(page).toHaveURL(target.href);
      page.off('request', record);
      expect(documents).toEqual([]);
      await openAlerts(page, true);
      const choose = main.getByRole('button', { name: name + ' · Investigate (2)' });
      await expect(choose).toBeVisible();
      await expect(main.getByRole('link', { name: /Investigate/u })).toHaveCount(0);
      await choose.press('Enter');
      await expect(choose).toHaveAttribute('aria-expanded', 'true');
      const child = main.getByRole('link', { name: 'Investigate: ' + name + ' #12' });
      await expect(child).toHaveAttribute('href', /\/alerts\/12\/investigate\?start=1784246400000/u);
      await child.focus();
      await expect(child).toBeInViewport({ ratio: 0.99 });
      const table = main.locator('[data-alert-workbench]');
      expect(await table.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await checkAlertTable(page);
      await choose.press('Space');
      await expect(choose).toHaveAttribute('aria-expanded', 'false');
      await expect(child).toBeHidden();
    }
  );
}
