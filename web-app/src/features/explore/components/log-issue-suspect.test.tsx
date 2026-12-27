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

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, expect, it } from 'vitest';
import en from '@/assets/i18n/explore/en-us.json';
import { ReleaseCommits } from './log-issue-suspect';

const i18n = createInstance();
const deployed = 'a'.repeat(40);
const owner = 'b'.repeat(40);

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
});
afterEach(cleanup);

function show(commits: string[], truncated: boolean, candidate = owner) {
  const range = { commits: commits.map(sha => ({ sha })), truncated };
  render(
    <I18nextProvider i18n={i18n}>
      <ReleaseCommits range={range} candidate={candidate} deployment={deployed} />
    </I18nextProvider>
  );
}

it('describes the visible prefix without claiming a total or inventing roles for unlisted SHAs', () => {
  const commits = Array.from({ length: 20 }, (_, index) => index.toString(16).padStart(40, '0'));
  show(commits, true);
  const summary = screen.getByText(/first 20 non-merge commits.*more/i);
  expect(summary).toBeVisible();
  expect(summary).not.toHaveTextContent(owner.slice(0, 12));
  expect(summary).not.toHaveTextContent(deployed.slice(0, 12));
  fireEvent.click(summary);
  const list = within(screen.getByRole('list'));
  expect(list.getAllByRole('listitem')).toHaveLength(20);
  expect(list.queryByText(en.explore.logIssues.suspect.lineCommit)).toBeNull();
  expect(list.queryByText(en.explore.logIssues.suspect.deployment)).toBeNull();
  expect(list.queryByRole('link')).toBeNull();
});

it('identifies both roles on a single commit without adding a second entry', () => {
  show([deployed], false, deployed);
  const summary = screen.getByText('Non-merge commits in this release (1)');
  expect(summary).not.toHaveTextContent(deployed.slice(0, 12));
  fireEvent.click(summary);
  const item = screen.getByRole('listitem');
  expect(item).toHaveTextContent(en.explore.logIssues.suspect.lineCommit);
  expect(item).toHaveTextContent(en.explore.logIssues.suspect.deployment);
  expect(item.querySelector('code')?.textContent).toBe(deployed.slice(0, 12));
  expect(within(item).getByTitle(deployed)).toBeVisible();
});

it('distinguishes similar commit prefixes in the release list and copy actions', () => {
  const similar = 'b'.repeat(12) + 'c'.repeat(28);
  show([owner, similar], false);
  fireEvent.click(screen.getByText('Non-merge commits in this release (2)'));
  for (const sha of [owner, similar]) {
    const prefix = sha.slice(0, 13);
    expect(screen.getByTitle(sha).textContent).toBe(prefix);
    expect(screen.getByRole('button', { name: 'Copy full SHA for commit ' + prefix })).toBeVisible();
  }
});

it('reports an explicitly empty range without creating a disclosure or a link', () => {
  show([], false);
  const count = screen.getByText('Non-merge commits in this release (0)');
  expect(count).toBeVisible();
  expect(count.closest('details')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});
