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
import { routeMetricFrames, routeMetricLabels } from './production-metric-chart-fixture';
import { longMetric } from './production-workbench-layout-fixtures';
import { prepareVisualPage } from './visual-page';

for (const receipt of [true, false]) {
  const source = receipt ? 'the telemetry receipt' : 'an ordinary time window';
  test('catalog selection keeps the metric query mode for ' + source + ' after reload', async ({ page }) => {
    const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
    const { start, end } = await routeMetricFrames(page, false, 's', undefined, 'harbor');
    const filter = 'hertzbeat_collector_id=~"^$"';
    const scope = {
      serviceName: 'checkout',
      serviceNamespace: 'shop',
      environment: 'preview',
      start: String(start),
      end: String(end)
    };
    await routeMetricLabels(page);
    const params = new URLSearchParams({ signal: 'metrics', metricFilter: filter, ...scope });
    if (receipt) params.set('intakeProfileId', 'server-direct');
    await page.goto('/explore?' + params.toString());
    const selection = page.locator('[data-metric-catalog]').getByRole('button', { name: longMetric, exact: true });
    await selection.press('Enter');
    await expect(selection).toHaveAttribute('aria-pressed', 'true');

    async function verifyRead(interact: () => Promise<unknown>) {
      const [request] = await Promise.all([
        page.waitForRequest(r => {
          const url = new URL(r.url());
          return url.pathname === '/api/ingestion/otlp/metrics/console' && url.searchParams.get('query') === longMetric;
        }),
        interact()
      ]);
      const args = new URL(request.url()).searchParams;
      expect(args.getAll('temporalAggregation')).toEqual([
        receipt ? 'rollup_samples:raw' : 'rollup_auto_weighted_v1:raw'
      ]);
      for (const [key, value] of Object.entries({ ...scope, filter })) expect(args.getAll(key)).toEqual([value]);
      await expect(page.getByRole('img', { name: 'Metric trend' }).locator('canvas').first()).toBeVisible();
    }

    await verifyRead(() => page.getByRole('button', { name: 'Query', exact: true }).press('Enter'));
    await verifyRead(() => page.reload());
    await page.getByRole('tab', { name: 'Data', exact: true }).click();
    await expect(page.getByRole('table', { name: 'Samples' }).locator('tbody tr')).toHaveCount(2);
    expect([...missing]).toEqual([]);
  });
}
