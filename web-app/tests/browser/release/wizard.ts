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

import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import type {
  DetectionResponse,
  RenderResponse,
  Signal
} from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import {
  api,
  button,
  capture,
  evidence,
  exchange,
  expect,
  input,
  label,
  login,
  origin,
  pathOf,
  responseData,
  test
} from './browser';
import { sourceTitles } from './sources';
import { localPort, platformName } from './sandbox';

const tokenApi = '/api/account/token';
export const signals: Signal[] = ['metrics', 'logs', 'traces'];
export type { Signal, DetectionResponse };
export type Selection = {
  id: keyof typeof sourceTitles;
  recipe?: string;
  choice?: string | RegExp;
  supported: Signal[];
  instance?: string;
  badAddress?: boolean;
  grpcOnly?: boolean;
  anonymousCollector?: true;
  preview?: Signal[];
};
export const selectedProfile = (s: Selection) => (s.anonymousCollector ? 'external-none' : 'server-direct');
export type Scope = { name: string; namespace: string; environment: string; serviceInstanceId: string };
export type Session = {
  page: Page;
  tag: string;
  service: Scope;
  token: string;
  recipe: string;
  blocks: Record<string, string>;
  reports: DetectionResponse[];
  selection: Selection;
};
export function sha256(input: string | Buffer) {
  return createHash('sha256').update(input).digest('hex');
}

export async function revoke(page: Page, name: string) {
  const tokens = () => api<{ name: string; id: number }[]>(page, tokenApi);
  const owned = (await tokens()).filter(r => r.name === name);
  expect(owned.length).toBeLessThanOrEqual(1);
  for (const row of owned) {
    expect(Number.isSafeInteger(row.id)).toBe(true);
    await api(page, tokenApi + '/' + row.id, 'DELETE');
  }
  expect((await tokens()).some(r => r.name === name)).toBe(false);
}

const inactiveEndpoint = 'http://127.0.0.1:19599/api/otlp';

export async function restoreEndpoint(page: Page) {
  const path = '/api/config/public-access';
  const current = await api<{ serverOtlpHttpEndpoint: string }>(page, path);
  if (current.serverOtlpHttpEndpoint !== inactiveEndpoint) return;
  const restored = { ...current, serverOtlpHttpEndpoint: origin() + '/api/otlp' };
  await api(page, path, 'POST', restored);
  expect(await api(page, path)).toEqual(restored);
}

async function choose(page: Page, selection: Selection, service: Scope) {
  const source = page.getByTitle(sourceTitles[selection.id], { exact: true });
  await source.click();
  if (selection.choice) {
    const option = button(page, selection.choice).last();
    if (await option.isVisible()) await option.click();
  }
  await expect(button(page, 'Continue')).toBeVisible();
  const vm = button(page, 'Host / VM');
  if (await vm.isVisible()) await vm.click();
  await button(page, 'Continue').click();
  await expect(input(page, 'Service name')).toBeEditable();
  const platform = page.locator('.ant-select').first();
  if (await platform.isVisible()) {
    await platform.click();
    const option = page
      .locator('.ant-select-dropdown:visible')
      .getByText('Linux ' + platformName().toUpperCase(), { exact: true });
    await option.first().click();
    await expect(platform).toContainText('Linux ' + platformName().toUpperCase());
  }
  await input(page, 'Service name').fill(service.name);
  await input(page, 'Service environment').fill(service.environment);
  if (!(await input(page, 'Service namespace').isVisible())) await label(page, 'Additional service attributes').click();
  await input(page, 'Service namespace').fill(service.namespace);
  await input(page, 'Service instance ID (optional)').fill(service.serviceInstanceId);
  await button(page, 'Next').click();
  if (selection.anonymousCollector) {
    const target = button(page, /^External OpenTelemetry Collector/);
    await target.click();
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('aside code')).toHaveText('http://127.0.0.1:4318');
  }
  if (selection.badAddress) {
    await button(page, 'Configure Server OTLP').click();
    const dialog = page.getByRole('dialog');
    await input(dialog, 'Server OTLP HTTP endpoint').fill(inactiveEndpoint);
    const saved = await exchange(page, 'POST', '/api/config/public-access', () => button(dialog, 'Save').click());
    await responseData(saved);
    await expect(dialog).toBeHidden();
  }
  await button(page, 'Next').click();
  if (selection.anonymousCollector) {
    await expect(button(page, 'Create access token')).toHaveCount(0);
    await expect(button(page, 'Next')).toBeEnabled();
  } else await expect(button(page, 'Create access token')).toBeEnabled();
}

async function issue(page: Page, name: string) {
  await button(page, 'Create access token').click();
  const modal = page.getByRole('dialog');
  await input(modal, 'Token name').fill(name);
  await modal.locator('.ant-select').click();
  await label(page, '7 days').click();
  const issued = await exchange(page, 'POST', tokenApi + '/generate', () => button(page, 'Generate').click());
  const token = (await responseData<{ token: string }>(issued)).token;
  if (!/^[a-zA-Z0-9.~_-]{8,4096}$/.test(token)) throw new Error('Invalid token');
  await expect(button(page, 'Previous')).toBeDisabled();
  return token;
}

async function copyBlocks(page: Page, guide: RenderResponse, token: string) {
  const blocks: Record<string, string> = {};
  const hashes: Record<string, string> = {};
  const expected = guide.blocks.filter(b => b.content);
  const copy = page.locator('article button');
  await expect(copy).toHaveCount(expected.length);
  for (const [index, block] of expected.entries()) {
    const template = block.content!;
    await copy.nth(index).click();
    const text = await page.evaluate(async () => {
      const clipboard = await navigator.clipboard.readText();
      await navigator.clipboard.writeText('');
      return clipboard;
    });
    if (!token) {
      expect(template).not.toMatch(/HERTZBEAT_TOKEN|OTEL_EXPORTER_OTLP_HEADERS|Authorization/i);
      expect(text === template, block.id).toBe(true);
    } else
      expect(!template.includes(token) && text === template.replaceAll('${HERTZBEAT_TOKEN}', token), block.id).toBe(
        true
      );
    hashes[block.id] = sha256(template);
    blocks[block.id] = text;
  }
  expect(Object.keys(hashes).length).toBeGreaterThan(0);
  return { blocks, hashes };
}

async function render(page: Page, service: Scope, tag: string, selection: Selection, token: string) {
  const response = await exchange(page, 'POST', '/api/instrumentation/render', () => button(page, 'Next').click());
  if (token) {
    expect(response.request().postData()?.includes(token)).toBe(false);
    expect((await response.text()).includes(token)).toBe(false);
  }
  const guide = await responseData<RenderResponse>(response);
  const request = response.request().postDataJSON() as { platform: string; environment: string };
  expect(request).toMatchObject({ platform: 'linux_' + platformName(), environment: 'vm' });
  expect(guide.recipeId).toBe(selection.recipe ?? selection.id);
  expect(guide.service).toEqual(service);
  const profile = selectedProfile(selection);
  expect(request).toMatchObject({ intakeProfileId: profile });
  expect(guide.intakeProfile.id).toBe(profile);
  if (selection.anonymousCollector)
    expect(guide.intakeProfile).toMatchObject({
      authentication: 'none',
      kind: 'external_otel_collector',
      endpoints: { http_protobuf: { url: 'http://127.0.0.1:4318' } }
    });
  for (const signal of signals) {
    const status = selection.supported.includes(signal)
      ? 'supported'
      : selection.preview?.includes(signal)
        ? 'preview'
        : 'unsupported';
    expect(guide.signals[signal], signal).toBe(status);
  }
  if (token) await expect(button(page, 'Start over')).toBeDisabled();
  const { blocks, hashes } = await copyBlocks(page, guide, token);
  if (token) await button(page, 'I saved this token').click();
  else await expect(button(page, 'I saved this token')).toHaveCount(0);
  await expect(button(page, 'Start over')).toBeEnabled();
  await expect(page.locator('body')).not.toContainText(
    'Guidance is available, but its localized description is not installed.'
  );
  if (token)
    expect(
      await page.evaluate(
        t => [location.href, JSON.stringify(sessionStorage), JSON.stringify(localStorage)].some(s => s.includes(t)),
        token
      )
    ).toBe(false);
  const versions = guide.components.map(c => [c.name, c.version]);
  evidence(tag + '-guide', {
    service,
    intakeProfileId: profile,
    recipe: guide.recipeId,
    platform: request.platform,
    versions,
    signals: guide.signals,
    hashes
  });
  await capture(page, tag + '-guide', [page.locator('pre, .ant-message, input, textarea, [role=dialog]')]);
  return blocks;
}

export async function withGuide(
  page: Page,
  tag: string,
  selection: Selection,
  run: (session: Session) => Promise<void>
) {
  const service = {
    name: tag,
    namespace: 'orders-' + tag.slice(-5),
    environment: 'canary-' + tag.slice(-5),
    serviceInstanceId: selection.instance ?? 'node-' + tag
  };
  if (selection.anonymousCollector) await page.goto('/observability/integration');
  else await login(page, '/observability/integration');
  const endpoint = '/api/config/public-access';
  const config = await api<{ serverOtlpHttpEndpoint: string; serverOtlpGrpcEndpoint: string | null }>(page, endpoint);
  expect(config.serverOtlpHttpEndpoint).toBe(origin() + '/api/otlp');
  if (config.serverOtlpGrpcEndpoint || selection.grpcOnly)
    expect(config.serverOtlpGrpcEndpoint).toBe('http://127.0.0.1:' + localPort('GRPC'));
  try {
    if (selection.grpcOnly)
      await test.step('Select the isolated gRPC-only destination and reload profiles', async () => {
        const updated = { ...config, serverOtlpHttpEndpoint: null };
        expect(await api(page, endpoint, 'POST', updated)).toEqual(updated);
        await page.reload();
      });
    await runGuide(page, tag, service, selection, run);
  } finally {
    if (selection.grpcOnly)
      await test.step('Restore the private server URLs and read them again', async () => {
        expect(await api(page, endpoint, 'POST', config)).toEqual(config);
        expect(await api(page, endpoint)).toEqual(config);
      });
  }
}

async function runGuide(
  page: Page,
  tag: string,
  service: Scope,
  selection: Selection,
  run: (s: Session) => Promise<void>
) {
  await test.step('Select the recipe, Linux host, destination and unique service', () =>
    choose(page, selection, service));
  try {
    const token = selection.anonymousCollector
      ? ''
      : await test.step('Issue a seven-day token with navigation locked until acknowledgement', () => issue(page, tag));
    const blocks =
      await test.step('Compare copied blocks with every rendered template and check credential isolation', () =>
        render(page, service, tag, selection, token));
    const reports: DetectionResponse[] = [];
    page.on('response', r => {
      if (pathOf(r) === '/api/instrumentation/detect' && r.status() === 200) {
        void r
          .json()
          .then((j: { code: number; data: DetectionResponse }) => {
            if (j.code === 0 && j.data.context.service.name === service.name) reports.push(j.data);
          })
          .catch(() => undefined);
      }
    });
    await run({ page, tag, service, token, blocks, recipe: selection.recipe ?? selection.id, reports, selection });
  } finally {
    if (!selection.anonymousCollector)
      await test.step('Revoke just this run’s token and read the token list again', () => revoke(page, tag));
  }
}

export async function startCheck(s: Session) {
  const old = s.reports.at(-1)?.context.startedAt ?? 0;
  await button(s.page, old ? 'New signal check' : 'Start signal check').click();
  await expect.poll(() => s.reports.at(-1)?.context.startedAt ?? 0).toBeGreaterThan(old);
  const d = s.reports.at(-1)!;
  expect(d.context.service).toEqual(s.service);
  expect(d.context.recipeId).toBe(s.recipe);
  expect(d.context.intakeProfileId).toBe(selectedProfile(s.selection));
  return d;
}

export async function observe(s: Session, received: Signal[], after = 0) {
  const state = Object.fromEntries(
    signals.map(signal => [
      signal,
      received.includes(signal)
        ? 'received'
        : s.selection.supported.includes(signal) || s.selection.preview?.includes(signal)
          ? 'waiting'
          : 'unsupported'
    ])
  );
  await expect
    .poll(
      () => {
        const d = s.reports.at(-1);
        if (!d || d.detectedAt < after) return null;
        return Object.fromEntries(signals.map(signal => [signal, d.signals[signal].status]));
      },
      { timeout: 40_000, intervals: [300, 600, 1000] }
    )
    .toEqual(state);
  const d = s.reports.at(-1)!;
  expect(d.context.service).toEqual(s.service);
  expect(d.polling.decision === 'complete').toBe(!Object.values(state).includes('waiting'));
  await expect(s.page.getByRole('link', { name: 'Open in Explore' })).toHaveCount(received.length);
  await expect(label(s.page, 'Received in window')).toHaveCount(received.length);
  return d;
}
