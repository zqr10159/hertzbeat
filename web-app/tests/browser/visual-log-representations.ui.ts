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
import { openVisualPage } from './visual-page';

for (const [locale, theme, width] of [
  ['en-US', 'default', 1331],
  ['zh-CN', 'dark', 390]
] as const) {
  test('keeps log display choices joined and keyboard accessible at ' + width + 'px', async ({ page }) => {
    const zh = locale === 'zh-CN';
    await page.setViewportSize({ width, height: 901 });
    await openVisualPage(page, 'explore-logs', locale, theme);
    const bar = page.locator('[data-log-representations]');
    const group = bar.getByRole('group', { name: zh ? '显示方式' : 'Show as', exact: true });
    const views = group.getByRole('button');
    await expect(views).toHaveText(
      zh
        ? ['日志', '时间序列', '表格', '排行榜', '饼图', '矩形树图']
        : ['Logs', 'Timeseries', 'Table', 'Toplist', 'Pie chart', 'Treemap']
    );
    await expect(views.locator('svg')).toHaveCount(6);
    const bounds = await views.evaluateAll(buttons =>
      buttons.map(button => {
        const { top, left, right } = button.getBoundingClientRect();
        return { top, left, right };
      })
    );
    for (const [index, box] of bounds.slice(1).entries()) {
      expect(Math.abs(box.top - bounds[0].top)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.left - bounds[index].right)).toBeLessThanOrEqual(1);
    }
    await views.nth(4).press('Tab');
    await expect(views.last()).toBeFocused();
    await expect(views.last()).toBeInViewport({ ratio: 0.95 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await views.nth(2).press('Space');
    await expect(group.getByRole('button', { pressed: true })).toHaveText(zh ? '表格' : 'Table');
  });
}
