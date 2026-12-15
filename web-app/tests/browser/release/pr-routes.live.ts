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
import { capture, evidence, expect, test } from './browser';

type Visit = { url: string; status: number; destination: string; missingInApp?: boolean };
test(
  'Navigation • use published deep links and reject intermediate telemetry and notification routes',
  { tag: '@route-ownership' },
  async ({ signedIn: page, tag }) => {
    const visits: Visit[] = [];
    const here = () => {
      const url = new URL(page.url());
      return url.pathname + url.search;
    };
    async function open(url: string, title: string, pathname: string, params: Record<string, string> = {}) {
      const r = await page.goto(url);
      expect(r?.status()).toBe(200);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      const actual = new URL(page.url());
      expect(actual.pathname).toBe(pathname);
      for (const [key, value] of Object.entries(params)) expect(actual.searchParams.getAll(key)).toEqual([value]);
      visits.push({ url, status: r!.status(), destination: here() });
    }
    const notices = ['receivers', 'templates', 'rules'];
    await test.step('Load the wizard, Explore and current notification tabs directly from the package', async () => {
      await open('/observability/integration', 'Connect telemetry', '/observability/integration');
      await open('/explore?signal=metrics', 'Metrics', '/explore', { signal: 'metrics' });
      for (const tab of notices) {
        const path = '/settings/notifications/' + tab;
        await open(path, tab === 'rules' ? 'Notification delivery rules' : 'Notification ' + tab, path);
      }
      await capture(page, tag + '-current');
    });
    await test.step('Follow bookmarks from a published release with service and tab intact', async () => {
      for (const [legacy, signal, title] of [
        ['metrics', 'metrics', 'Metrics'],
        ['log', 'logs', 'Logs'],
        ['trace', 'traces', 'Traces']
      ]) {
        await open('/' + legacy + '/manage?serviceName=' + tag, title, '/explore', { signal, serviceName: tag });
      }
      await open('/alert/notice?tab=rules', 'Notification delivery rules', '/settings/notifications/rules');
      expect(new URL(page.url()).searchParams.has('tab')).toBe(false);
      await capture(page, tag + '-bookmark');
    });
    await test.step('Confirm intermediate paths have no working destination', async () => {
      for (const tab of notices) {
        const path = '/alerts/notifications/' + tab;
        await open(path, 'Page not found', path);
      }
      await capture(page, tag + '-removed');
      const retired = [
        '/ingestion/otlp?tab=java',
        '/ingestion/otlp/metrics?query=cpu',
        '/ingestion/otlp/grpc/java?tab=setup'
      ];
      // The server's authentication filter runs before route matching. Prove independently
      // that browser history cannot take a signed-in user to a retired screen.
      for (const url of retired) {
        await page.goto('/observability/integration');
        const current = page.getByRole('heading', { name: 'Connect telemetry', exact: true });
        await expect(current).toBeVisible();
        await page.evaluate(path => history.pushState(null, '', path), url);
        await page.goBack();
        await expect(page).toHaveURL('/observability/integration');
        await page.goForward();
        await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible();
        await expect(current).toBeHidden();
        expect(here()).toBe(url);
        if (url === retired[0]) await capture(page, tag + '-retired');
        const r = await page.reload();
        expect(r?.status()).toBe(401);
        expect(r?.request().redirectedFrom()).toBeNull();
        expect(here()).toBe(url);
        visits.push({ url, status: r!.status(), destination: here(), missingInApp: true });
      }
      evidence(tag + '-routes', visits);
    });
  }
);
