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
import { configureJavaService, installInstrumentation } from './production-operational-fixtures';
import { openVisualPage, prepareVisualPage } from './visual-page';

test('catalog can start telemetry intake and return without a service identity', async ({ page }) => {
  await openVisualPage(page, 'entities', 'en-US');
  await installInstrumentation(page);
  await page.getByRole('main').getByRole('link', { name: 'Connect telemetry' }).press('Enter');
  await expect(page).toHaveURL(/\/observability\/integration\?from=catalog$/u);
  await page.getByRole('button', { name: 'Return to catalog' }).click();
  await expect(page).toHaveURL(/\/entities(\?|$)/u);
});

test('observed service intake prefills the real form and returns to its exact deployment', async ({ page }) => {
  await prepareVisualPage(page, 'entity-detail', 'en-US');
  await installInstrumentation(page);
  const deployment = new URLSearchParams({
    deployment: 'observed',
    serviceName: 'checkout-api',
    serviceNamespace: 'Store',
    environment: 'prod',
    start: '1796637600000',
    end: '1796639400000',
    timeZone: 'Asia/Seoul'
  });
  await page.goto('/entities/7?' + deployment);
  const link = page.getByRole('main').getByRole('link', { name: 'Connect telemetry' });
  await link.click();
  await expect(page).toHaveURL(/from=catalog/u);
  const params = new URL(page.url()).searchParams;
  for (const [key, value] of deployment) expect(params.get(key)).toBe(value);
  await configureJavaService(page);
  await expect(page.getByRole('textbox', { name: 'Service name', exact: true }).first()).toHaveValue('checkout-api');
  await page.getByRole('button', { name: 'Return to catalog' }).click();
  await expect(page).toHaveURL(/\/entities\/7\?/u);
  const restored = new URL(page.url()).searchParams;
  for (const [key, value] of deployment) expect(restored.get(key)).toBe(value);
});
