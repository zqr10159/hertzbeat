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
import { api, button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { chooseOption, dialog, namedRow, submit } from './pr-crud';

const credentials = '/api/managed-credentials';
const variables = '/api/shared-variables';
type Revision = { id: string; name: string; reference: string; version: number };
type Credential = Revision & { revoked: boolean; accountMask: string };
type Variable = Revision & { valueJson: string; type: string };

test(
  'Settings • rotate an isolated website credential, reload masks and revoke',
  { tag: '@credential-revisions' },
  async ({ signedIn: page, tag }) => {
    const secrets = [randomUUID(), randomUUID()];
    const users = ['account-' + tag, 'rotated-' + tag];
    const read = async () => {
      const list = await api<{ encryptionReady: boolean; items: Credential[] }>(page, credentials);
      expect(list.encryptionReady).toBe(true);
      expect([...users, ...secrets].some(value => JSON.stringify(list).includes(value))).toBe(false);
      const rows = list.items.filter(item => item.name === tag);
      expect(rows).toHaveLength(1);
      return rows[0];
    };
    const row = namedRow(page, tag);
    const form = dialog(page);
    const user = form.locator('input#username');
    const secret = form.locator('input#password');
    const first =
      await test.step('Create with a one-use value and verify the catalog exposes only its mask', async () => {
        await page.goto('/settings/credentials');
        await button(page, /New credential/)
          .first()
          .click();
        await form.locator('input#name').fill(tag);
        await user.fill(users[0]);
        await expect(secret).toHaveAttribute('type', 'password');
        await secret.fill(secrets[0]);
        await submit(page, 'POST', credentials, 'Save');
        await expect(row).toContainText('a***');
        const found = await read();
        expect(found).toMatchObject({
          version: 1,
          reference: 'cred:' + found.id + '@1',
          revoked: false,
          accountMask: 'a***',
          bindings: []
        });
        return found;
      });
    await test.step('Reopen an empty secret field and rotate without changing identity', async () => {
      await button(row, 'Edit').click();
      await expect(user).toHaveValue('');
      await expect(secret).toHaveValue('');
      await user.fill(users[1]);
      await secret.fill(secrets[1]);
      await submit(page, 'POST', credentials + '/' + first.id + '/revisions', 'Save');
      await expect(row).toContainText('r***');
      await page.reload();
      await expect(row).toContainText('v2');
      expect(await read()).toMatchObject({
        id: first.id,
        version: 2,
        reference: 'cred:' + first.id + '@2',
        revoked: false,
        accountMask: 'r***'
      });
    });
    await test.step('Revoke just this credential and verify both controls stay disabled', async () => {
      await button(row, 'Revoke').click();
      const r = await exchange(page, 'POST', credentials + '/' + first.id + '/revoke', () =>
        button(page, 'OK').last().click()
      );
      await responseData(r);
      await expect(row).toContainText('Revoked');
      await page.reload();
      await expect(button(row, 'Edit')).toBeDisabled();
      await expect(button(row, 'Revoke')).toBeDisabled();
      const last = await read();
      expect(last).toMatchObject({ id: first.id, revoked: true });
      evidence(tag + '-credential', {
        id: first.id,
        first: first.version,
        rotated: 2,
        final: last.version,
        revoked: last.revoked
      });
      await capture(page, tag + '-revoked');
    });
  }
);

test(
  'Settings • validate, create and revise a typed shared variable',
  { tag: '@shared-revisions' },
  async ({ signedIn: page, tag }) => {
    const name = tag.toUpperCase().replaceAll('-', '_');
    const read = async () => (await api<Variable[]>(page, variables)).filter(item => item.name === name);
    const row = namedRow(page, name);
    const form = dialog(page);
    const field = form.getByRole('textbox').first();
    const value = form.getByRole('textbox').last();
    const first = await test.step('Reject an invalid name before creating the exact text revision', async () => {
      await page.goto('/settings/variables');
      await button(page, /New variable/)
        .first()
        .click();
      await field.fill('1-wrong');
      await value.fill(tag);
      await button(form, 'Save').click();
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(await read()).toEqual([]);
      await field.fill(name);
      await submit(page, 'POST', variables, 'Save');
      await expect(row).toBeVisible();
      const found = await read();
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        version: 1,
        reference: 'var:' + found[0].id + '@1',
        valueJson: JSON.stringify(tag),
        type: 'TEXT'
      });
      return found[0];
    });
    const stale = await page.context().newPage();
    const previous = dialog(stale);
    const input = previous.getByRole('textbox').last();
    const path = variables + '/' + first.id + '/revisions';
    await stale.goto('/settings/variables');
    await button(namedRow(stale, name), 'Edit').click();
    await expect(input).toHaveValue(tag);
    const literal = '1.0000000000000001';
    await test.step('Change the value type and ensure the number survives reload without string coercion', async () => {
      await button(row, 'Edit').click();
      await expect(field).toHaveValue(name);
      await expect(value).toHaveValue(tag);
      await chooseOption(page, form.getByRole('combobox').first(), 'Number');
      await value.fill(literal);
      await submit(page, 'POST', variables + '/' + first.id + '/revisions', 'Save');
      await expect(row).toContainText('Number');
      await page.reload();
      await expect(row).toContainText('v2');
      const after = await read();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({
        id: first.id,
        version: 2,
        reference: 'var:' + first.id + '@2',
        type: 'NUMBER',
        valueJson: literal
      });
      evidence(tag + '-variable', { first, after: after[0] });
      await capture(page, tag + '-variable');
    });
    await test.step('Reject a conflicting edit from a second page, confirm discard and reload every decimal digit', async () => {
      await input.fill(tag + '-stale');
      const conflict = await exchange(stale, 'POST', path, () => button(previous, 'Save').click());
      expect(conflict.status()).toBe(409);
      expect(await conflict.json()).toMatchObject({ msg: 'SHARED_VARIABLE_CONFLICT' });
      await expect(button(previous, 'Load latest revision')).toBeEnabled();
      const blockedSave = button(previous, 'Save');
      await expect(blockedSave).toBeDisabled();
      await expect(blockedSave).not.toHaveAttribute('aria-busy', 'true');
      await expect(blockedSave.locator('[aria-label="loading"]')).toHaveCount(0);
      await expect(input).toHaveValue(tag + '-stale');
      await capture(stale, tag + '-conflict');
      await button(previous, 'Load latest revision').click();
      await button(stale, 'Discard changes').click();
      await expect(input).toHaveValue(literal);
      expect(await read()).toMatchObject([{ id: first.id, version: 2, valueJson: literal }]);
    });
    await test.step('Write a boolean from the refreshed page and confirm its literal in both views', async () => {
      await chooseOption(stale, previous.getByRole('combobox').first(), 'Boolean');
      await chooseOption(stale, previous.getByRole('combobox').last(), 'False');
      await submit(stale, 'POST', path, 'Save');
      await expect(namedRow(stale, name)).toContainText('v3');
      await page.reload();
      await expect(row).toContainText('Boolean');
      await expect(row).toContainText('v3');
      const [latest] = await read();
      expect(latest).toMatchObject({
        id: first.id,
        reference: 'var:' + first.id + '@3',
        version: 3,
        type: 'BOOLEAN',
        valueJson: 'false'
      });
      evidence(tag + '-latest', { latest, conflict: 409 });
      await capture(page, tag + '-boolean');
    });
    await stale.close();
  }
);
