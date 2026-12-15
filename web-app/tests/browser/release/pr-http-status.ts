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
import type { Page } from '@playwright/test';

import { button, capture, evidence, expect, test } from './browser';
import { scope, type Purchase } from './pr-orders';

const predicate = 'hertzbeat.http.status_code=503';

type Trace = {
  traceId: string;
  representativeSpan: { spanId: string; serviceName: string; serviceNamespace: string };
};

async function resultsFor(page: Page, batch: Purchase, filtered: boolean, submit: () => Promise<unknown>) {
  const [response] = await Promise.all([
    page.waitForResponse(
      r =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === '/api/traces/query-v2' &&
        (r.request().postDataJSON() as { shape: string }).shape === 'list'
    ),
    submit()
  ]);
  const request = response.request().postDataJSON() as {
    scope: { attributeFilter?: string };
    requestId: string;
    window: unknown;
  };
  expect(response.status()).toBe(200);
  const query = { serviceName: batch.checkout, serviceNamespace: batch.namespace, environment: batch.primary };
  expect(request.scope).toMatchObject(query);
  expect(request.scope.attributeFilter).toBe(filtered ? predicate : undefined);
  expect(request.window).toMatchObject({ start: batch.start, end: batch.end });
  const result = (await response.json()) as {
    requestId: string;
    evidence: { data: { content: Trace[] } };
  };
  const selected = batch.records.filter(x => x.environment === batch.primary && (!filtered || x.httpStatus === 503));
  expect(result).toMatchObject({
    requestId: request.requestId,
    shape: 'list',
    evidence: {
      state: 'ready',
      population: 'matched_traces',
      window: request.window,
      data: { totalElements: selected.length }
    }
  });
  const actual = result.evidence.data.content;
  expect(actual).toHaveLength(selected.length);
  const links = page.getByRole('link', { name: /^Investigate / });
  await expect(links).toHaveCount(selected.length);
  const rows = [];
  for (const { traceId, spanId } of selected) {
    const span = { spanId, serviceName: batch.checkout, serviceNamespace: batch.namespace };
    expect(actual.find(x => x.traceId === traceId)?.representativeSpan).toMatchObject(span);
    const href = await page.getByRole('link', { name: new RegExp('trace ' + traceId) }).getAttribute('href');
    const target = new URL(href!, page.url()).searchParams;
    expect(target.getAll('traceId')).toEqual([traceId]);
    expect(target.getAll('spanId')).toEqual([spanId]);
    rows.push({ traceId, spanId });
  }
  const params = new URL(page.url()).searchParams;
  for (const [key, value] of Object.entries(scope(batch))) expect(params.getAll(key)).toEqual([value]);
  expect(params.getAll('attributeFilter')).toEqual(filtered ? [predicate] : []);
  return { query: request.scope, window: request.window, rows };
}

export async function checkHttpStatus(page: Page, batch: Purchase) {
  const tag = batch.checkout;
  const query = async () => button(page, 'Query').click();
  await test.step('Filter the seven real requests by HTTP 503, then reload the same trace and server span', async () => {
    const params = new URLSearchParams({ signal: 'traces', ...scope(batch) });
    await page.goto('/explore?' + params.toString());
    await expect(page.getByRole('link', { name: /^Investigate / })).toHaveCount(5);
    await button(page, 'HTTP status').click();
    const field = page.getByRole('combobox', { name: 'HTTP status', exact: true });
    await field.click();
    await field.fill('503');
    await field.press('Enter');
    await expect(button(page, 'HTTP status · 503')).toBeVisible();
    const initial = await resultsFor(page, batch, true, query);
    const reload = await resultsFor(page, batch, true, () => page.reload());
    expect(reload).toEqual(initial);
    evidence(tag + '-http-applied', { initial, reload });
    await capture(page, tag + '-http-503');
  });
  await test.step('Remove the draft status filter, keep the applied result, then restore all five matching trace IDs', async () => {
    await button(page, 'Remove HTTP status').click();
    await expect(
      page.getByText('Query draft changed. Results still show the last executed query.', { exact: true })
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /^Investigate / })).toHaveCount(1);
    expect(new URL(page.url()).searchParams.get('attributeFilter')).toBe(predicate);
    const clear = await resultsFor(page, batch, false, query);
    await expect(button(page, 'Remove HTTP status')).toHaveCount(0);
    evidence(tag + '-http-restored', clear);
    await capture(page, tag + '-http-restored');
  });
}
