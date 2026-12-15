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
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import type { Page } from '@playwright/test';
import { api, button, capture, evidence, exchange, expect, input, responseData, test } from './browser';
import { chooseOption } from './pr-crud';
import { versionedProfiles } from './pr-profile';

const providers = '/api/agent/model-providers';
const list = providers + '/configurations';
const panel = (page: Page) => page.getByRole('tabpanel', { name: 'Providers' });
type Provider = { uid: string; model: string; protocol: string; apiKeyConfigured: boolean; baseUrl: string };
type State = { activeProviderUid: string | null; providers: Provider[] };
type Probe = { model: string; path?: string; authenticated: boolean; tools: boolean; stream: boolean };

async function probeFixture(tag: string) {
  const key = randomUUID();
  const requests: Probe[] = [];
  const endpoint = createServer((req, res) => {
    if (req.method !== 'POST' || !['/v1/chat/completions', '/v1/responses'].includes(req.url ?? '')) {
      res.writeHead(404).end();
      return;
    }
    void json(req)
      .then(data => {
        const { model, tools, stream } = data as { model: string; tools?: unknown; stream?: boolean };
        const authenticated = req.headers.authorization === 'Bearer ' + key;
        requests.push({ path: req.url, model, authenticated, tools: !!tools, stream: !!stream });
        const answer = {
          id: 'response-' + tag,
          model,
          object: 'response',
          output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: tag }] }]
        };
        const chat = {
          id: 'chat-' + tag,
          model,
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: tag }, finish_reason: 'stop' }]
        };
        res.writeHead(authenticated ? 200 : 401, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify(
            authenticated ? (req.url === '/v1/responses' ? answer : chat) : { error: { message: 'fixture denied' } }
          )
        );
      })
      .catch(() => {
        res.writeHead(400).end();
      });
  });
  endpoint.listen(0, '127.0.0.1');
  await once(endpoint, 'listening');
  const address = endpoint.address();
  if (!address || typeof address === 'string') throw Error('Fixture unavailable');
  return {
    key,
    requests,
    baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
    close() {
      endpoint.closeAllConnections();
      endpoint.close();
    }
  };
}
async function testConnection(page: Page, model: string, protocol: string, allowed = true) {
  const response = await exchange(page, 'POST', providers + '/connection-tests', () =>
    button(panel(page), 'Test connection').click()
  );
  const receipt = await responseData<{ model: string; protocol: string; category: string; httpStatus: number }>(
    response
  );
  expect(receipt).toMatchObject({
    model,
    protocol,
    category: allowed ? 'OK' : 'AUTHENTICATION',
    httpStatus: allowed ? 200 : 401
  });
  if (allowed) await expect(panel(page)).toContainText('Connection succeeded. Text generation responded.');
}

test(
  'Models • probe, save, switch protocol, restore the default and delete',
  { tag: '@model-provider' },
  async ({ signedIn: page, tag }) => {
    const service = await probeFixture(tag);
    const { baseUrl, requests, key } = service;
    const read = async () => {
      const state = await api<State>(page, list);
      expect(JSON.stringify(state).includes(key)).toBe(false);
      return state;
    };
    const root = panel(page);
    const secret = root.locator('input[type=password]:visible');
    try {
      await page.goto('/models');
      const original = await read();
      expect(original).toMatchObject({ activeProviderUid: null, providers: [] });
      await test.step('Reject a synthetic wrong key, then probe the unsaved form without activating it', async () => {
        await button(root, 'Add provider').click();
        await chooseOption(page, root.getByRole('combobox', { name: 'Provider type' }), 'OpenAI Compatible');
        await input(root, 'Base URL').fill(baseUrl);
        await input(root, 'Model').fill(tag);
        await secret.fill(randomUUID());
        await testConnection(page, tag, 'chat-completions', false);
        await secret.fill(key);
        await testConnection(page, tag, 'chat-completions');
        expect(requests).toEqual(
          [false, true].map(authenticated => ({
            model: tag,
            path: '/v1/chat/completions',
            authenticated,
            stream: false,
            tools: false
          }))
        );
        expect(await read()).toEqual(original);
      });
      const uid = await test.step('Persist a masked configuration and reopen without exposing the key', async () => {
        await responseData(await exchange(page, 'POST', list, () => button(root, 'Save provider').click()));
        await expect(root).toContainText(tag);
        const state = await read();
        expect(state.providers).toHaveLength(1);
        expect(state.providers[0]).toMatchObject({
          baseUrl,
          model: tag,
          protocol: 'chat-completions',
          apiKeyConfigured: true
        });
        await page.reload();
        await button(root, 'Edit').click();
        await expect(secret).toHaveValue('');
        await expect(input(root, 'Base URL')).toHaveValue(baseUrl);
        return state.providers[0].uid;
      });
      await test.step('Select Responses, require its exact request path and preserve the saved key', async () => {
        await chooseOption(page, root.getByRole('combobox', { name: 'API protocol' }), 'Responses');
        await testConnection(page, tag, 'responses');
        expect(requests[2]).toEqual({
          model: tag,
          path: '/v1/responses',
          authenticated: true,
          tools: false,
          stream: false
        });
        await responseData(await exchange(page, 'PUT', list + '/' + uid, () => button(root, 'Save provider').click()));
        await expect(button(root, 'Edit')).toBeVisible();
        expect((await read()).providers[0]).toMatchObject({
          uid,
          model: tag,
          protocol: 'responses',
          apiKeyConfigured: true
        });
        await capture(page, tag + '-model');
      });
      await versionedProfiles(page, tag, uid, baseUrl, key, requests);
      await test.step('Select the local provider, restore the previous default and remove the exact UID', async () => {
        const use = button(root, 'Use');
        const active = providers + '/active';
        await responseData(await exchange(page, 'PUT', active + '/' + uid, () => use.click()));
        expect((await read()).activeProviderUid).toBe(uid);
        await responseData(await exchange(page, 'DELETE', active, () => use.click()));
        expect((await read()).activeProviderUid).toBeNull();
        await button(root, 'Delete').click();
        await responseData(await exchange(page, 'DELETE', list + '/' + uid, () => button(page, 'OK').last().click()));
        await expect(root).not.toContainText(tag);
        expect(await read()).toEqual(original);
        expect(requests).toHaveLength(5);
        evidence(tag + '-model', { uid, requests, removed: true });
      });
    } finally {
      service.close();
      for (const p of (await read()).providers.filter(v => v.model === tag && v.baseUrl === baseUrl))
        await api(page, list + '/' + p.uid, 'DELETE');
    }
  }
);
