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
import { serviceGraph } from './visual-service-map-fixture';
import { prepareVisualPage } from './visual-page';

test('the selected service opens each signal and returns to the same node', async ({ page }) => {
  await prepareVisualPage(page, 'explore-logs', 'en-US');
  const start = 1772500860000;
  const end = start + 90000;
  const window = { start: String(start), end: String(end), timeZone: 'Asia/Seoul' };
  const responses = new Map<string, unknown>([
    ['/api/topology', serviceGraph()],
    ['/api/topology/relations', { graph: serviceGraph(), sampleTimes: {}, nextCursor: null }],
    ['/api/entities/services/observations/map', { services: [], partial: false }],
    ['/api/entities/services/observations/map/profiles', { services: [], partial: false }]
  ]);
  await page.route(
    url => responses.has(url.pathname),
    route =>
      route.fulfill({ json: { code: 0, data: responses.get(new URL(route.request().url()).pathname), msg: null } })
  );
  await page.setViewportSize({ width: 1331, height: 901 });
  const navigations: string[] = [];
  page.on('framenavigated', frame => {
    if (frame !== page.mainFrame()) return;
    const url = new URL(frame.url());
    if (url.pathname === '/explore') navigations.push(url.searchParams.get('signal') ?? '');
  });
  const origin = new URLSearchParams({
    ...window,
    sourceKind: 'otlp-trace-call',
    depth: '1',
    focusEntityId: '1',
    nodeId: 'checkout'
  });
  await page.goto('/topology?' + origin.toString());
  const panel = page.getByRole('complementary', { name: 'Selection details' });
  for (const [signal, label] of [
    ['traces', 'Explore traces'],
    ['logs', 'Explore logs'],
    ['metrics', 'Query signals']
  ] as const) {
    await panel.getByRole('button', { name: label, exact: true }).click();
    await page.waitForURL('**/explore?**');
    const query = new URL(page.url()).searchParams;
    expect(query.getAll('signal')).toEqual([signal]);
    expect(Object.fromEntries(query)).toMatchObject({
      ...window,
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'canary'
    });
    if (signal === 'metrics') {
      await expect(page.getByRole('heading', { name: 'Metrics', exact: true })).toBeVisible();
    }
    await page.goBack();
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(url => url.pathname === '/topology' && url.searchParams.get('nodeId') === 'checkout');
  }
  // The first two Back actions must remain safe while Explore is still loading.
  expect(navigations.filter((signal, i) => signal !== navigations[i - 1])).toEqual(['traces', 'logs', 'metrics']);
});
