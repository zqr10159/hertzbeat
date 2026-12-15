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

import { api, button, capture, evidence, expect, login, test } from './browser';

import { sourceTitles } from './sources';

type Catalog = {
  sources: { id: keyof typeof sourceTitles; groupIds: string[]; recipeIds: string[]; support: string }[];
  groups: { id: string }[];
  recipes: { id: string }[];
};

for (const width of [1440, 390]) {
  test(
    'directory ' + width + ' • categories, search, keyboard selection and active monitoring',
    { tag: `@directory-${width}` },
    async ({ page, tag }) => {
      await page.setViewportSize({ width, height: 940 });
      await login(page, '/observability/integration');
      const search = page.getByPlaceholder('Search sources');
      const tiles = page.locator('section[aria-label] button[aria-pressed][title]');
      const catalog = await api<Catalog>(page, '/api/instrumentation/catalog');
      const all = button(page, /^Available guides/);
      const list = async () => (await tiles.evaluateAll(nodes => nodes.map(n => n.getAttribute('title')))).sort();
      await test.step('Check every visible source against the server catalog and its recipes', async () => {
        await expect(search).toBeVisible();
        expect(catalog.sources.map(s => s.id).sort()).toEqual(Object.keys(sourceTitles).sort());
        expect(
          catalog.sources.every(
            s =>
              s.support !== 'unsupported' &&
              s.recipeIds.length &&
              s.recipeIds.every(id => catalog.recipes.some(r => r.id === id))
          )
        ).toBe(true);
        await expect(tiles).toHaveCount(catalog.sources.length);
        expect(await list()).toEqual(Object.values(sourceTitles).sort());
        expect(await tiles.evaluateAll(nodes => nodes.every(n => !n.matches(':disabled')))).toBe(true);
        await expect(page.locator('details')).toHaveCount(0);
        await capture(page, tag + '-directory');
        evidence(tag + '-sources', {
          width,
          sourceIds: catalog.sources.map(s => s.id),
          recipes: catalog.recipes.map(s => s.id)
        });
      });
      for (const name of ['Quick start', 'Applications', 'Collectors', 'Logs', 'Infrastructure']) {
        await test.step('Select and verify category ' + name, async () => {
          const group = name.replace(' ', '_').toLowerCase();
          const expected = catalog.sources
            .filter(s => s.groupIds.includes(group))
            .map(s => sourceTitles[s.id])
            .sort();
          const rail = page
            .locator('nav')
            .getByRole('button', { name: new RegExp('^' + name + '\\s*' + expected.length + '$') });
          await rail.click();
          await expect(rail).toHaveAttribute('aria-current', 'true');
          expect(await list()).toEqual(expected);
        });
      }
      await test.step('Reset categories, resolve runtime aliases and clear an empty search', async () => {
        for (const [term, title] of Object.entries({
          Go: 'Go',
          golang: 'Go',
          'C++': 'C++',
          pwsh: 'PowerShell',
          otelcol: 'OpenTelemetry Collector',
          filelog: 'HertzBeat file logs',
          'Spring Boot': 'Java',
          Flask: 'Python',
          logger: 'Syslog',
          'Fluent Bit': 'Fluent Bit'
        })) {
          await search.fill(term);
          await expect(tiles).toHaveCount(1);
          await expect(tiles.first()).toHaveAttribute('title', title);
          await expect(all).toHaveAttribute('aria-current', 'true');
        }
        await search.fill('MySQL');
        await expect(tiles).toHaveCount(0);
        await all.click();
        await expect(search).toHaveValue('');
        await expect(tiles).toHaveCount(catalog.sources.length);
      });
      await test.step('Open the active monitor editor from the directory', async () => {
        const link = page.getByRole('link', { name: 'New monitor', exact: true });
        const href = await link.getAttribute('href');
        expect(href).toMatch(/^\/monitors\//);
        await link.click();
        await expect.poll(() => new URL(page.url()).pathname).toBe('/monitors/new');
        expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/observability/integration');
        await expect(page.getByRole('main')).toBeVisible();
        await page.goBack();
        await expect(search).toBeVisible();
        await search.fill('pwsh');
        await tiles.press('Enter');
        await button(page, 'Continue').click();
        await expect(page.getByRole('textbox', { name: 'Service name', exact: true })).toBeEditable();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      });
    }
  );
}
