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

import { expect, test } from '@playwright/test';
import { expectReachable, resize } from './visual-interactions';
import { openVisualPage, prepareVisualPage, readyVisualPage } from './visual-page';

test('preserves the desktop navigation choice when a narrow layout comes and goes', async ({ page }) => {
  await page.setViewportSize({ width: 1331, height: 901 });
  const missing = await prepareVisualPage(page, 'explore-logs', 'en-US', 'default', { preserveStorage: true });
  await page.goto('/explore?signal=logs&timeRange=last-30m&searchSyntax=structured-v1');
  await readyVisualPage(page, 'explore-logs');
  const sidebar = page.getByTestId('shell-navigation');
  const collapse = page.getByRole('button', { name: 'Collapse navigation' });
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  await expectReachable(collapse);
  await collapse.press('Enter');
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await page.reload();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  const expand = page.getByRole('button', { name: 'Expand navigation' });
  await expand.press('Space');
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  await resize(page, 390, 760);
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await expect(expand).toHaveCount(0);
  await page.reload();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await resize(page, 1331);
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  expect([...missing]).toEqual([]);
});

for (const width of [320, 390, 768]) {
  test('shows the most severe runtime state and opens all diagnostics at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await openVisualPage(page, 'explore-logs', 'en-US');
    const trigger = page.getByRole('button', { name: 'Runtime status: Needs attention' });
    await expectReachable(trigger);
    await expect(trigger).toHaveAttribute('data-status', 'degraded');
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Runtime status' });
    await expect(dialog).toBeVisible();
    const groups = dialog.getByRole('group');
    await expect(groups).toHaveCount(3);
    await expect(groups.last()).toContainText('Needs attention');
    await expect(dialog.getByRole('link')).toHaveCount(3);
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await resize(page, 1331);
    await expect(trigger).toHaveCount(0);
    await expect(page.getByTestId('shell-status-collector')).toHaveAttribute('data-status', 'degraded');
  });
}

for (const width of [320, 390, 768]) {
  test(
    'opens full mobile navigation, keeps the signal scope and restores keyboard focus at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      await openVisualPage(page, 'explore-logs', 'en-US');
      const trigger = page.getByRole('button', { name: 'Primary navigation', exact: true });
      const dialog = page.getByRole('dialog', { name: 'Primary navigation', exact: true });
      await expectReachable(trigger);
      const before = new URL(page.url()).searchParams;
      await trigger.press('Enter');
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const current = dialog.getByRole('link', { name: 'Logs', exact: true });
      await expect(current).toHaveAttribute('aria-current', 'page');
      await current.focus();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await trigger.press('Space');
      const metrics = dialog.getByRole('link', { name: 'Metrics', exact: true });
      await expect(metrics).toBeVisible();
      const destination = new URL((await metrics.getAttribute('href'))!, page.url());
      expect(destination.searchParams.get('signal')).toBe('metrics');
      for (const key of ['start', 'end', 'timeRange']) expect(destination.searchParams.get(key)).toBe(before.get(key));
      await metrics.press('Enter');
      await expect(dialog).toBeHidden();
      await expect.poll(() => new URL(page.url()).searchParams.get('signal')).toBe('metrics');
      await trigger.click();
      await expect(dialog.getByRole('link', { name: 'Metrics', exact: true })).toHaveAttribute('aria-current', 'page');
      await resize(page, 1331);
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toHaveCount(0);
      await expect(page.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');
    }
  );
}

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test('places the theme switch tooltip inside the viewport with motion ' + reducedMotion, async ({ page }) => {
    await page.setViewportSize({ width: 1331, height: 901 });
    await openVisualPage(page, 'explore-logs', 'en-US');
    await page.emulateMedia({ reducedMotion });
    const toggle = page.getByRole('switch', { name: 'Use dark theme' });
    const detail = page.getByRole('tooltip').filter({ hasText: 'Use dark theme' });
    await toggle.focus();
    await expect(detail).toBeInViewport({ ratio: 1 });
    await toggle.blur();
    await expect(detail).toBeHidden();
    await resize(page, 390);
    await toggle.focus();
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await expect(detail).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
