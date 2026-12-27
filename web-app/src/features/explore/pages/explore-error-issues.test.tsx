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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Grid } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import type { IssueSample } from '../model/log-error-issues';
import { ExploreErrorIssues } from './explore-error-issues';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../controller/use-log-preference-scope', () => ({
  useLogPreferenceScope: () => ({ workspaceId: 'team', username: 'reviewer' }),
  useLogAdministratorIdentity: () => undefined
}));
vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  apiMessageGet: vi.fn()
}));

const get = vi.mocked(apiMessageGet);
const id = '0855b683-4d32-4ce5-8b3c-614755d1234f';
const impact = { unique: 0, unidentified: 1 };
const issue = {
  id,
  service: 'invoice',
  type: 'Error',
  message: 'Missing invoice',
  frame: 'invoice.ts · findInvoice',
  explicitFingerprint: null,
  firstNs: '1500000000',
  lastNs: '1500000000',
  occurrences: 1,
  users: impact,
  sessions: impact
};
const suspect = vi.fn<() => Promise<unknown>>();
const title = 'explore.logIssues.title';
const suspectTitle = 'explore.logIssues.suspect.title';
const unconfigured = 'explore.logIssues.suspect.unconfigured';

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const sourceFor = vi.fn();
function renderIssues(
  inspectCommit?: boolean,
  release?: string,
  items = [issue],
  samples: IssueSample[] = [],
  ungrouped = 0
) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: false } } });
  get.mockImplementation(async path => {
    if (path.includes('/suspect-commit')) return suspect();
    if (path.includes('/lifecycle'))
      return { editable: false, timeline: { status: 'open', owner: null, revision: 0, changes: [] } };
    if (path.includes('/error-issues/')) {
      const id = items.find(item => path.includes(item.id))?.id;
      return { state: 'ready', id, occurrences: samples.length, items: samples };
    }
    const start = Number(new URL(path, window.location.origin).searchParams.get('page')) * 20;
    return {
      state: 'ready',
      errors: items.length + ungrouped,
      ungrouped,
      matchedIssues: items.length,
      items: items.slice(start, start + 20)
    };
  });
  suspect.mockResolvedValue({ state: 'unconfigured' });
  const view = (inspectCommit?: boolean, release?: string) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ExploreErrorIssues
          query={{ signal: 'logs', timeRange: 'last-30m', serviceName: 'invoice', timeZone: 'UTC' }}
          window={{ from: 1000, to: 2000 }}
          revision={0}
          inspectCommit={inspectCommit}
          sourceFor={sourceFor}
          release={release}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(view(inspectCommit, release));
  return (inspectCommit?: boolean, release?: string) => rerender(view(inspectCommit, release));
}

it('keeps both issue reads and attribution lazy in Explore', async () => {
  renderIssues();
  expect(screen.getByText(title).closest('details')).not.toHaveAttribute('open');
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(title));
  await waitFor(() => expect(get).toHaveBeenCalledOnce(), { timeout: 3000 });
  fireEvent.click(await screen.findByRole('button', { name: issue.message }));
  expect(screen.getByText(suspectTitle).closest('details')).not.toHaveAttribute('open');
  expect(suspect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(suspectTitle));
  expect(await screen.findByText(unconfigured)).toBeVisible();
  expect(suspect).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
  'opens the service shortcut and preserves keyboard dismissal and manual collapse (desktop %s)',
  async md => {
    vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ md });
    renderIssues(true, '2.1');
    const summary = screen.getByText(title);
    expect(summary.closest('details')).toHaveAttribute('open');
    summary.focus();
    expect(summary).toHaveFocus();
    const trigger = await screen.findByRole('button', { name: issue.message }, { timeout: 4000 });
    const attribution = await screen.findByText(suspectTitle);
    expect(screen.queryByText(/suspect.chooseIssue/)).toBeNull();
    expect(attribution.closest('details')).toHaveAttribute('open');
    expect(await screen.findByText(unconfigured)).toBeVisible();
    expect(screen.getByText('hertzbeat.logs.suspect-commits.repositories')).toBeVisible();
    expect(screen.getByText('explore.logIssues.suspect.fallback')).toBeVisible();
    expect(suspect).toHaveBeenCalledTimes(1);
    attribution.focus();
    expect(attribution).toHaveFocus();
    fireEvent.click(attribution);
    await waitFor(() => expect(screen.queryByText(unconfigured)).toBeNull());
    fireEvent.keyDown(attribution, { key: 'Escape', keyCode: 27 });
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(summary);
    await waitFor(() => expect(screen.queryByText(issue.message)).toBeNull());
    expect(summary.closest('details')).not.toHaveAttribute('open');
  }
);

const evidence = {
  state: 'matched',
  release: '1.8',
  revision: 'a'.repeat(64),
  commit: 'b'.repeat(64),
  path: 'src/invoice.ts',
  line: 31,
  uid: 'first-error',
  firstNs: '750000000',
  authored: '1970-01-01T00:00:00Z',
  nearby: ['c'.repeat(64)]
};

it('requires an explicit choice when some errors could not be grouped', async () => {
  renderIssues(true, '2.1', [issue], [], 1);
  expect(await screen.findByText(/suspect.chooseIssue/)).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(suspect).not.toHaveBeenCalled();
});

it('distinguishes same-title issues by frame, marks only the active issue and restores its trigger', async () => {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ md: true });
  const other = { ...issue, id: '8f1caa90-f040-47b7-9cc6-2c1a547930d1', frame: 'invoice.ts · saveInvoice' };
  renderIssues(true, '2.1', [issue, other]);
  const [first, second] = await screen.findAllByRole('button', { name: issue.message }, { timeout: 4000 });
  expect(first).toHaveAccessibleDescription(expect.stringContaining(issue.frame));
  expect(second).toHaveAccessibleDescription(expect.stringContaining(other.frame));
  expect(suspect).not.toHaveBeenCalled();
  fireEvent.click(first!);
  expect(first).toHaveAttribute('aria-current', 'true');
  fireEvent.click(second!);
  expect(first).not.toHaveAttribute('aria-current');
  expect(second).toHaveAttribute('aria-current', 'true');
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(other.frame)).toBeVisible();
  expect(within(dialog).queryByText(issue.frame)).toBeNull();
  fireEvent.keyDown(dialog, { key: 'Escape', keyCode: 27 });
  await waitFor(() => expect(second).toHaveFocus());
  expect(second).not.toHaveAttribute('aria-current');
});

it('clears the open issue when paging through the release instead of leaving stale evidence beside new rows', async () => {
  const items = Array.from({ length: 21 }, (_, index) => ({
    ...issue,
    id: issue.id.slice(0, -2) + String(index).padStart(2, '0'),
    message: 'Invoice ' + index
  }));
  renderIssues(true, '2.1', items);
  fireEvent.click(await screen.findByRole('button', { name: 'Invoice 0' }));
  expect(await screen.findByText(unconfigured)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'explore.logTransactions.next' }));
  expect(await screen.findByRole('button', { name: 'Invoice 20' })).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(suspect).toHaveBeenCalledOnce();
});

it('shows one linked SHA when the deployed commit also made the last edit', async () => {
  const sha = evidence.revision;
  const href = 'https://git.example.org/team/app/commit/' + sha;
  sourceFor.mockReturnValue({ candidate: href, deployment: href });
  renderIssues(true, '2.1');
  suspect.mockResolvedValueOnce({ ...evidence, release: '2.1', firstNs: issue.firstNs, commit: sha });
  expect(await screen.findByText('explore.logIssues.suspect.sameCommit')).toBeVisible();
  const link = screen.getByRole('link', { name: sha });
  expect(link).toHaveAttribute('href', href);
  expect(link).toHaveTextContent(sha.slice(0, 12));
  expect(link).not.toHaveTextContent(sha);
  expect(screen.getByText('explore.logIssues.suspect.lineOwner')).toBeVisible();
});

it('keeps similar candidate and deployment prefixes distinct, including for unlinked commits', async () => {
  const commit = 'a'.repeat(12) + 'b'.repeat(52);
  renderIssues(true, '2.1');
  suspect.mockResolvedValueOnce({ ...evidence, commit });
  const candidate = await screen.findByTitle(commit);
  const deployed = screen.getByTitle(evidence.revision);
  expect(candidate.textContent).toBe(commit.slice(0, 13));
  expect(deployed.textContent).toBe(evidence.revision.slice(0, 13));
});

it('distinguishes retained evidence from the release filter, copies full SHAs and only links to the local sample', async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  renderIssues(true, '2.1');
  suspect.mockResolvedValue({ ...evidence, repository: 'https://untrusted.invalid' });
  expect(await screen.findByText(evidence.release)).toBeVisible();
  expect(screen.getByText('explore.logIssues.suspect.scope')).toBeVisible();
  expect(screen.queryByText('explore.logIssues.suspect.candidateHint')).toBeNull();
  const file = screen.getByText('invoice.ts:31');
  expect(file).toBeVisible();
  expect(file.closest('code')).toHaveTextContent(evidence.path + ':31');
  expect(screen.getByText(evidence.commit.slice(0, 12))).toHaveAttribute('title', evidence.commit);
  expect(screen.getByText(evidence.revision.slice(0, 12))).toHaveAttribute('title', evidence.revision);
  const sample = screen.getByRole('link', { name: 'explore.logIssues.suspect.viewSample' });
  const url = new URL(sample.getAttribute('href')!, window.location.origin);
  expect(url.origin).toBe(window.location.origin);
  expect(url.pathname).toBe('/explore');
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ logRecordUid: evidence.uid, start: '750', end: '751' });
  expect(screen.getAllByRole('link')).toEqual([sample]);
  expect(sourceFor).not.toHaveBeenCalled();
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'explore.logIssues.suspect.copyDeployment' }));
  expect(await screen.findByText('explore.logFieldMenu.copied')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'explore.logIssues.suspect.copyCandidate' }));
  expect(await screen.findByText('explore.logFieldMenu.failed')).toBeVisible();
  expect(writeText.mock.calls).toEqual([[evidence.revision], [evidence.commit]]);
  expect(get.mock.calls.every(([path]) => path.startsWith('/api/logs/error-issues'))).toBe(true);
  expect(get.mock.calls.filter(([path]) => path.includes('/suspect-commit')).map(([path]) => path)).toEqual([
    '/api/logs/error-issues/' + id + '/suspect-commit'
  ]);
});

it.each(['changed', 'existing', 'unchanged'])(
  'shows %s evidence for the verified deployment pair and copies the stack location',
  async state => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const comparison = {
      state,
      baselineVersion: '1.9',
      baselineRevision: 'd'.repeat(64),
      repositoryUrl: 'https://git.example.org/team/app',
      source: 'ci',
      eventId: '2',
      baselineSource: 'ci',
      baselineEventId: '1'
    };
    sourceFor.mockReturnValue({ attribution: comparison });
    renderIssues(true, '2.1');
    suspect.mockResolvedValueOnce({ ...evidence, firstNs: issue.firstNs, release: '2.1', comparison });
    expect(await screen.findByText('explore.logIssues.suspect.' + state)).toBeVisible();
    expect(sourceFor).toHaveBeenCalledWith(expect.objectContaining({ comparison }));
    expect(screen.queryByText('explore.logIssues.suspect.candidateHint')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /git.example/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'explore.logIssues.suspect.copyLocation' }));
    expect(writeText).toHaveBeenCalledWith(evidence.path + ':31');
    fireEvent.click(screen.getByRole('button', { name: 'explore.logIssues.suspect.copyDiff' }));
    expect(writeText).toHaveBeenCalledWith('git diff ' + comparison.baselineRevision + ' ' + evidence.revision);
  }
);

const releaseComparison = {
  state: 'changed',
  baselineVersion: '1.9',
  baselineRevision: 'd'.repeat(64),
  repositoryUrl: 'https://git.example.org/team/app',
  source: 'ci',
  eventId: '2',
  baselineSource: 'ci',
  baselineEventId: '1'
};

it('shows the verified range in server order, labels the two roles and keeps the diff available', async () => {
  const commits = [evidence.revision, 'e'.repeat(64), evidence.commit];
  const range = { commits, truncated: false };
  const repository = releaseComparison.repositoryUrl;
  const entries = commits.map(sha => ({ sha, href: repository + '/-/commit/' + sha }));
  const href = repository + '/-/compare/' + releaseComparison.baselineRevision + '..' + evidence.revision;
  sourceFor.mockReturnValue({
    attribution: { ...releaseComparison, range: { ...range, commits: entries } },
    comparison: { baseline: releaseComparison.baselineVersion, href }
  });
  renderIssues(true, '2.1');
  const comparison = { ...releaseComparison, range };
  suspect.mockResolvedValueOnce({ ...evidence, release: '2.1', firstNs: issue.firstNs, comparison });
  const summary = await screen.findByText('explore.logIssues.suspect.releaseCount');
  expect(sourceFor).toHaveBeenCalledWith(expect.objectContaining({ comparison }));
  const panel = screen.getByText(suspectTitle).closest('details')!;
  expect([...panel.querySelectorAll('dt')].map(node => node.textContent)).toEqual(
    ['location', 'lineOwner', 'deployment', 'diff', 'occurrence'].map(key => 'explore.logIssues.suspect.' + key)
  );
  expect(panel.querySelector('dl')!.compareDocumentPosition(summary)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(summary).not.toHaveTextContent('explore.logIssues.suspect.distinctCommits');
  expect(screen.queryByText('explore.logIssues.suspect.verify')).toBeNull();
  expect(screen.queryByTitle(evidence.nearby[0]!)).toBeNull();
  expect(screen.getAllByText('1.9')).toHaveLength(1);
  expect(screen.getAllByText('2.1')).toHaveLength(1);
  expect(screen.getByRole('link', { name: /serviceMap.context.viewGitDiff/ })).toHaveAttribute('href', href);
  expect(screen.getByRole('button', { name: 'explore.logIssues.suspect.copyDiff' })).toBeVisible();
  const details = summary.closest('details')!;
  expect(details).not.toHaveAttribute('open');
  fireEvent.click(summary);
  const rows = within(details).getAllByRole('listitem');
  expect(rows.map(row => row.querySelector('code')?.title)).toEqual(commits);
  expect(rows[0]).toHaveTextContent('explore.logIssues.suspect.deployment');
  expect(rows[2]).toHaveTextContent('explore.logIssues.suspect.lineCommit');
  for (const entry of entries) {
    const link = within(details).getByRole('link', { name: entry.sha });
    expect(link).toHaveAttribute('href', entry.href);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
});

it('never promotes the raw range or directory history when the service rejects the comparison', async () => {
  const sha = 'e'.repeat(64);
  const comparison = { ...releaseComparison, range: { commits: [sha], truncated: false } };
  sourceFor.mockReturnValue({ repository: releaseComparison.repositoryUrl });
  renderIssues(true, '2.1');
  suspect.mockResolvedValueOnce({ ...evidence, firstNs: issue.firstNs, release: '2.1', comparison });
  expect(await screen.findByText('explore.logIssues.suspect.candidateHint')).toBeVisible();
  expect(screen.queryByTitle(sha)).toBeNull();
  expect(screen.queryByText('explore.logIssues.suspect.releaseCount')).toBeNull();
  expect(screen.getByTitle(evidence.nearby[0]!).closest('a')).toBeNull();
});

it('keeps an earlier first error scoped to its verified deployment without inferring a release diff', async () => {
  const expand = vi.fn();
  sourceFor.mockReturnValue({ beforeWindow: { expand } });
  renderIssues(true, evidence.release);
  suspect.mockResolvedValueOnce({ ...evidence, comparison: releaseComparison });
  expect(await screen.findByText('explore.logIssues.suspect.beforeWindow')).toBeVisible();
  expect(sourceFor).toHaveBeenCalledWith(expect.objectContaining({ windowFirstNs: issue.firstNs }));
  expect(screen.queryByText('explore.logIssues.suspect.candidateHint')).toBeNull();
  expect(screen.queryByText('explore.logIssues.suspect.changed')).toBeNull();
  expect(screen.queryByText('explore.logIssues.suspect.diff')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'explore.logIssues.suspect.expandRelease' }));
  expect(expand).toHaveBeenCalledOnce();
});

it('uses service-confirmed source links for the matching first occurrence and deployed line', async () => {
  const repo = 'https://github.com/company/invoice';
  sourceFor.mockReturnValue({
    repository: repo,
    deployment: repo + '/commit/' + evidence.revision,
    candidate: repo + '/commit/' + evidence.commit,
    line: repo + '/blob/' + evidence.revision + '/src/invoice.ts#L31',
    comparison: { baseline: '1.9', href: repo + '/compare/previous..' + evidence.revision }
  });
  renderIssues(true, '2.1');
  suspect.mockResolvedValueOnce({ ...evidence, release: '2.1', firstNs: issue.firstNs });
  const line = await screen.findByRole('link', { name: evidence.path + ':31' });
  expect(line).toHaveAttribute('href', repo + '/blob/' + evidence.revision + '/src/invoice.ts#L31');
  expect(screen.getByRole('link', { name: evidence.commit })).toHaveAttribute(
    'href',
    repo + '/commit/' + evidence.commit
  );
  const diff = screen.getByRole('link', { name: /serviceMap.context.viewGitDiff.*1\.9.*2\.1/ });
  expect(diff).toHaveAttribute('href', repo + '/compare/previous..' + evidence.revision);
  expect(diff).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
  const nearby = screen.getByTitle(evidence.nearby[0]!);
  expect(nearby.closest('details')).not.toHaveAttribute('open');
  expect(nearby.closest('a')).toBeNull();
  expect(screen.getByRole('link', { name: evidence.revision })).toHaveAttribute(
    'rel',
    expect.stringContaining('noreferrer')
  );
});
it.each([true, false])('clears the detail and hides cached evidence on a release switch (desktop %s)', async md => {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ md });
  const next = renderIssues(false, '2.1');
  suspect.mockResolvedValueOnce(evidence);
  next(true, '2.1');
  expect(await screen.findByTitle(evidence.commit)).toBeVisible();
  let resolve!: (value: unknown) => void;
  suspect.mockReturnValueOnce(
    new Promise(done => {
      resolve = done;
    })
  );
  next(true, '2.2');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByTitle(evidence.commit)).toBeNull();
  await waitFor(() => expect(screen.getByText(suspectTitle).parentElement).toHaveTextContent('common.loading'));
  expect(screen.getByLabelText('explore.logIssues.release')).toHaveValue('2.2');
  expect(screen.queryByTitle(evidence.commit)).toBeNull();
  expect(suspect).toHaveBeenCalledTimes(2);
  resolve({ state: 'unconfigured' });
  expect(await screen.findByText(unconfigured)).toBeVisible();
  expect(screen.queryByTitle(evidence.commit)).toBeNull();
  const paths = get.mock.calls.map(([path]) => path);
  expect(paths.some(path => path.includes('/error-issues?') && path.includes('release=2.2'))).toBe(true);
  expect(paths.some(path => path.includes('/' + id + '?') && path.includes('release=2.2'))).toBe(true);
});

it('offers retry instead of opening an invalid sample or rendering partial evidence', async () => {
  renderIssues(true);
  suspect.mockResolvedValueOnce({ ...evidence, uid: 'https://untrusted.invalid/path' }).mockResolvedValueOnce(evidence);
  fireEvent.click(await screen.findByRole('button', { name: issue.message }));
  expect(await screen.findByText('explore.logIssues.suspect.failed')).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByTitle(evidence.commit)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
  expect(await screen.findByTitle(evidence.commit)).toBeVisible();
});

it('links a verified window sample when attribution is unconfigured without calling it the first error', async () => {
  const sample = { uid: 'window-error', release: '2.1', nanos: issue.lastNs, message: issue.message };
  renderIssues(true, '2.1', [issue], [{ ...sample, destination: 'ready' }]);
  const action = await screen.findByRole('link', { name: 'explore.logIssues.suspect.windowSample' });
  const url = new URL(action.getAttribute('href')!, window.location.origin);
  expect(url.origin).toBe(window.location.origin);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ logRecordUid: sample.uid, start: '1000', end: '2000' });
  expect(screen.queryByText('explore.logIssues.suspect.occurrence')).toBeNull();
  expect(screen.queryByText('explore.logIssues.suspect.deployment')).toBeNull();
  expect(screen.queryByText('explore.logIssues.suspect.fallback')).toBeNull();
});

it('offers the verified sample without guessing a release or a commit on ambiguous evidence', async () => {
  const sample = { uid: 'window-error', release: null, nanos: issue.lastNs, message: issue.message };
  renderIssues(true, '2.1', [issue], [{ ...sample, destination: 'ready' }]);
  suspect.mockResolvedValueOnce({ state: 'ambiguous' });
  expect(await screen.findByText('explore.logIssues.suspect.ambiguous')).toBeVisible();
  const action = await screen.findByRole('link', { name: 'explore.logIssues.suspect.viewSample' });
  expect(action).toHaveAttribute('title', sample.uid);
  expect(screen.queryByText('explore.logIssues.suspect.occurrence')).toBeNull();
  expect(screen.queryByText('explore.logIssues.suspect.windowSample')).toBeNull();
  expect(screen.queryByText('explore.logIssues.suspect.lineOwner')).toBeNull();
  expect(sourceFor).not.toHaveBeenCalled();
});

it('disambiguates sample links that display the same millisecond', async () => {
  const row = { release: '2.1', destination: 'ready', message: issue.message } as const;
  const samples = [
    { ...row, uid: 'latest', nanos: '1500000100' },
    { ...row, uid: 'earlier', nanos: '1500000000' }
  ];
  renderIssues(true, row.release, [issue], samples);
  const list = within(await screen.findByRole('list', { name: 'explore.logIssues.samples' }));
  for (const { uid } of samples) {
    expect(list.getByTitle(uid)).toHaveTextContent(uid);
    expect(list.getByTitle(uid)).toHaveAccessibleName(expect.stringContaining(uid));
  }
});

it('keeps the exact record on each sample time without repeating the issue title or printing raw IDs', async () => {
  const row = { release: '2.1', nanos: issue.lastNs, destination: 'ready' } as const;
  const samples = [
    { ...row, uid: 'most-recent', message: issue.message },
    { ...row, uid: 'earlier', message: 'Invoice timed out', nanos: '1412000000' }
  ];
  renderIssues(true, row.release, [issue], samples);
  const list = within(await screen.findByRole('list', { name: 'explore.logIssues.samples' }));
  expect(list.queryByText(issue.message)).toBeNull();
  expect(list.getByText('Invoice timed out')).toBeVisible();
  for (const { uid } of samples) {
    const link = list.getByTitle(uid);
    expect(link).toHaveAccessibleName(/00:00:01/);
    expect(link).not.toHaveTextContent(uid);
    expect(link).toHaveAttribute('href', expect.stringContaining('logRecordUid=' + uid));
  }
});

it('reopens attribution on the next issue and cancels the previous request in the nonmodal rail', async () => {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ md: true });
  const other = { ...issue, id: '8f1caa90-f040-47b7-9cc6-2c1a547930d1', message: 'Invalid invoice' };
  renderIssues(true, '2.1', [issue, other]);
  let finish!: (value: unknown) => void;
  suspect.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    })
  );
  const first = await screen.findByRole('button', { name: issue.message });
  expect(suspect).not.toHaveBeenCalled();
  fireEvent.click(first);
  expect(screen.getByRole('dialog').tagName).toBe('DIV');
  const pending = get.mock.calls.find(([path]) => path.endsWith('/' + id + '/suspect-commit'));
  expect(pending?.[1]?.signal?.aborted).toBe(false);
  fireEvent.click(screen.getByText(suspectTitle));
  await waitFor(() => expect(screen.getByText(suspectTitle).closest('details')).not.toHaveAttribute('open'));
  fireEvent.click(screen.getByRole('button', { name: other.message }));
  expect(pending?.[1]?.signal?.aborted).toBe(true);
  finish(evidence);
  expect(await screen.findByText(unconfigured)).toBeVisible();
  expect(screen.getByText(suspectTitle).closest('details')).toHaveAttribute('open');
  expect(screen.queryByTitle(evidence.commit)).toBeNull();
  expect(get.mock.calls.some(([path]) => path.endsWith('/' + other.id + '/suspect-commit'))).toBe(true);
});
