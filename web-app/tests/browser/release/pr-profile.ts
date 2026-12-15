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
import { api, button, capture, evidence, exchange, expect, request, responseData, test } from './browser';
import { chooseOption, dialog, submit } from './pr-crud';

const list = '/api/models/profiles';
const receipts = '/api/models/verifications';
type Profile = {
  revisionId: string;
  profileId: string;
  version: number;
  name: string;
  providerUid: string;
  credentialRevoked: boolean;
  credentialConfigured: boolean;
};
type Receipt = { revisionId: string; status: string; checkedAt: number };

export async function versionedProfiles(
  page: Page,
  tag: string,
  uid: string,
  baseUrl: string,
  key: string,
  requests: unknown[]
) {
  const tab = page.getByRole('tab', { name: 'Model profiles' });
  const panel = page.getByRole('tabpanel', { name: 'Model profiles' });
  const row = panel.getByRole('row').filter({ hasText: tag });
  const address = (p: Profile) => list + '/revisions/' + encodeURIComponent(p.revisionId);
  async function verify(p: Profile) {
    await button(row, 'Test connection').click();
    const modal = dialog(page);
    await expect(modal).toContainText(p.name + ' · v' + p.version);
    await expect(modal).toContainText(baseUrl);
    const route = receipts + '/' + encodeURIComponent(p.revisionId);
    const result = await responseData<Receipt>(
      await exchange(page, 'POST', route, () => button(modal, 'Test connection').click())
    );
    expect(result).toMatchObject({ revisionId: p.revisionId, status: 'OK' });
    expect(result.checkedAt).toBeGreaterThan(0);
    await expect(row).toContainText('Connection succeeded');
    expect(await api<Receipt[]>(page, receipts)).toContainEqual(result);
    return result;
  }
  async function create(previous?: Profile) {
    const version = previous ? 2 : 1;
    const name = tag + '-language-' + version;
    await button(previous ? row : panel, previous ? 'Publish revision' : 'New profile').click();
    const modal = dialog(page);
    if (!previous) await chooseOption(page, modal.getByRole('combobox').first(), tag + ' · ' + baseUrl);
    else await expect(modal.getByLabel('Name')).toHaveValue(previous.name);
    await modal.getByLabel('Name').fill(name);
    const p = (await submit(
      page,
      'POST',
      previous ? list + '/' + previous.profileId + '/revisions' : list,
      'Publish'
    )) as Profile;
    expect(JSON.stringify(p).includes(key)).toBe(false);
    expect(p).toMatchObject({
      name,
      version,
      providerUid: uid,
      protocol: 'responses',
      model: tag,
      capability: 'LANGUAGE',
      credentialConfigured: true,
      credentialRevoked: false
    });
    expect(p.revisionId).toBe(p.profileId + '@' + version);
    expect(await api(page, address(p))).toEqual(p);
    await expect(row).toContainText(name);
    await expect(row).toContainText('Not verified');
    return p;
  }
  await tab.click();
  const first =
    await test.step('Publish a language profile without making a request and verify its own revision', async () => {
      const p = await create();
      expect(requests).toHaveLength(3);
      const receipt = await verify(p);
      expect(requests).toHaveLength(4);
      await capture(page, tag + '-profile');
      return { p, receipt };
    });
  const second = await test.step('Publish a second revision and reject reuse of the previous receipt', async () => {
    const p = await create(first.p);
    expect(p.profileId).toBe(first.p.profileId);
    expect(await api(page, address(first.p))).toEqual(first.p);
    expect(requests).toHaveLength(4);
    const receipt = await verify(p);
    expect(requests).toHaveLength(5);
    return { p, receipt };
  });
  await test.step('Read the persisted receipt after reload, then revoke the exact key and reject further tests', async () => {
    await page.reload();
    await tab.click();
    await expect(row).toContainText(second.p.name);
    await expect(row).toContainText('Connection succeeded');
    const revoked = await api<Profile>(page, address(second.p) + '/revoke', 'POST', {});
    expect(revoked).toMatchObject({ revisionId: second.p.revisionId, credentialRevoked: true });
    await button(panel, 'Refresh').click();
    await expect(row).toContainText('Credential revoked');
    await expect(button(row, 'Test connection')).toBeDisabled();
    expect(await api(page, address(first.p))).toEqual(first.p);
    const denied = await request(page, receipts + '/' + encodeURIComponent(second.p.revisionId), 'POST', {}, 400);
    const rejection = (await denied.json()) as { code: number; msg: string };
    expect(rejection.code).not.toBe(0);
    expect(rejection.msg).toBe('MODEL_CREDENTIAL_REVOKED');
    expect(requests).toHaveLength(5);
    evidence(tag + '-profile', { first, second, revoked, reason: rejection.msg });
    await capture(page, tag + '-revoked-model');
  });
  await page.getByRole('tab', { name: 'Providers', exact: true }).click();
}
