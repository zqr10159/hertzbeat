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
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { useRuntimeCommit } from './use-runtime-commit';

vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session: { workspaceId: 'shop' } }) }));
vi.mock('@/core/http/api-message', async original => ({
  ...(await original<typeof import('@/core/http/api-message')>()),
  apiMessageGet: vi.fn()
}));

const scope = { serviceName: 'checkout', serviceNamespace: 'orders', environment: 'prod' };
const repo = 'https://git.example.org/acme/checkout';
const revision = { repositoryUrl: repo, commitSha: 'a'.repeat(40), signals: ['traces'] };
const selected = {
  ...scope,
  ...revision,
  signal: 'traces' as const,
  version: '2.4',
  start: 200,
  end: 800,
  sampleTime: 320
};
const settings = {
  revision: 'c'.repeat(64),
  locations: [{ id: 'one', provider: 'gitlab', repositoryUrl: repo, paths: [] }],
  pipelines: [],
  suggestions: [],
  fingerprints: []
};
const evidence = {
  state: 'ready',
  workspaceId: 'shop',
  entityId: '23',
  identity: scope,
  start: 200,
  end: 800,
  events: [],
  candidates: [],
  requestGroups: [],
  deployments: [],
  monitors: [],
  trend: [],
  truncated: false,
  telemetry: 'ready',
  versions: [{ version: '2.4', firstSeen: 210, lastSeen: 500, signals: ['traces'], revisions: [revision] }]
};
const read = vi.mocked(apiMessageGet);
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapper = ({ children }: PropsWithChildren) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
afterEach(() => {
  cleanup();
  client.clear();
  vi.resetAllMocks();
});

it('confirms the exact span resource against the observed service and its approved origin', async () => {
  read.mockResolvedValueOnce(evidence).mockResolvedValueOnce(settings);
  const { result, rerender } = renderHook(s => useRuntimeCommit(s), { wrapper, initialProps: selected });
  await waitFor(() =>
    expect(result.current).toEqual({
      state: 'verified',
      repository: repo,
      commit: repo + '/-/commit/' + revision.commitSha
    })
  );
  expect(read.mock.calls[0]?.[0]).toContain('serviceName=checkout&serviceNamespace=orders&environment=prod');
  expect(read.mock.calls[1]?.[0]).toBe('/api/entities/23/code-locations');
  rerender({ ...selected, commitSha: 'b'.repeat(40) });
  expect(result.current).toEqual({ state: 'unverified' });
  rerender({ ...selected, version: '2.3' });
  expect(result.current).toEqual({ state: 'unverified' });
  rerender({ ...selected, environment: 'staging' });
  expect(result.current).toEqual({ state: 'loading' });
  await waitFor(() => expect(result.current).toEqual({ state: 'unavailable' }));
});
const pipeline = { id: 'ship', url: 'https://build.example.org/job/checkout' };
const run = {
  ...scope,
  ...revision,
  version: selected.version,
  eventId: '41',
  source: 'cd',
  time: 260,
  status: 'SUCCESS',
  rollback: false,
  pipelineId: pipeline.id,
  runUrl: pipeline.url + '/41'
};
it('identifies the active build at the selected span time and drops it if the span no longer matches', async () => {
  const later = { ...run, eventId: '42', time: 420, runUrl: pipeline.url + '/42', rollback: true };
  read
    .mockResolvedValueOnce({ ...evidence, events: [later, run] })
    .mockResolvedValueOnce({ ...settings, pipelines: [pipeline] });
  const { result, rerender } = renderHook(s => useRuntimeCommit(s), { wrapper, initialProps: selected });
  await waitFor(() => expect(result.current.run).toEqual({ label: 'ship #41', url: run.runUrl }));
  rerender({ ...selected, sampleTime: later.time });
  expect(result.current.run).toBeUndefined();
  rerender({ ...selected, sampleTime: 490 });
  expect(result.current.run).toEqual({ label: 'ship #42', url: later.runUrl });
  rerender({ ...selected, sampleTime: 251 });
  expect(result.current.run).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
});
it.each([
  { events: [run], truncated: true },
  { events: [run], telemetry: 'unavailable' },
  { events: [run, { ...run, eventId: 'concurrent' }] },
  { events: [run, { ...run, time: 310, eventId: 'rollback', rollback: true, commitSha: 'b'.repeat(40) }] },
  { events: [{ ...run, version: 'reused' }] },
  { events: [{ ...run, repositoryUrl: repo + '-fork' }] },
  { events: [{ ...run, runUrl: pipeline.url + '-other/41' }] }
])('keeps the verified commit without guessing a build for uncertain traffic (%#)', async state => {
  read.mockResolvedValueOnce({ ...evidence, ...state }).mockResolvedValueOnce({ ...settings, pipelines: [pipeline] });
  const { result } = renderHook(() => useRuntimeCommit(selected), { wrapper });
  await waitFor(() => expect(result.current.state).toBe('verified'));
  expect(result.current.run).toBeUndefined();
});
it('uses the selected log time and requires its revision to be observed on logs', async () => {
  const log = { ...selected, signal: 'logs' as const };
  read
    .mockResolvedValueOnce({
      ...evidence,
      events: [run],
      versions: [{ ...evidence.versions[0], signals: ['logs'], revisions: [{ ...revision, signals: ['logs'] }] }]
    })
    .mockResolvedValueOnce({ ...settings, pipelines: [pipeline] });
  const { result } = renderHook(() => useRuntimeCommit(log), { wrapper });
  await waitFor(() => expect(result.current.run).toEqual({ label: 'ship #41', url: run.runUrl }));
  expect(result.current.commit).toBe(repo + '/-/commit/' + revision.commitSha);
});
it('does not grant a log link for a revision seen only on traces', async () => {
  read.mockResolvedValueOnce(evidence).mockResolvedValueOnce(settings);
  const { result } = renderHook(() => useRuntimeCommit({ ...selected, signal: 'logs' }), { wrapper });
  await waitFor(() => expect(result.current).toEqual({ state: 'unverified' }));
  expect(read).toHaveBeenCalledTimes(1);
});
it('never trusts a deployment, a log-only SHA or another service in place of a trace resource', async () => {
  read.mockResolvedValueOnce({
    ...evidence,
    versions: [{ ...evidence.versions[0], signals: ['logs'], revisions: [{ ...revision, signals: ['logs'] }] }]
  });
  const { result } = renderHook(() => useRuntimeCommit(selected), { wrapper });
  await waitFor(() => expect(result.current).toEqual({ state: 'unverified' }));
  expect(read).toHaveBeenCalledTimes(1);
});
it('does not borrow a more specific service when the trace has no environment', async () => {
  read.mockResolvedValueOnce(evidence).mockResolvedValueOnce(settings);
  const { result } = renderHook(() => useRuntimeCommit({ ...selected, environment: undefined }), { wrapper });
  await waitFor(() => expect(result.current).toEqual({ state: 'unavailable' }));
  expect(read).toHaveBeenCalledTimes(1);
});
it('does not link a repository which the administrator has not confirmed', async () => {
  read.mockResolvedValueOnce(evidence).mockResolvedValueOnce({ ...settings, locations: [] });
  const { result } = renderHook(() => useRuntimeCommit(selected), { wrapper });
  await waitFor(() => expect(result.current).toEqual({ state: 'unverified' }));
});
it('ignores missing inputs and refuses credential-bearing URLs, partial revisions and invalid windows before any read', () => {
  const { result } = renderHook(() => useRuntimeCommit(undefined), { wrapper });
  expect(result.current.state).toBe('idle');
  for (const override of [
    { repositoryUrl: 'https://u:p@git.example.org/acme/checkout' },
    { commitSha: 'abc' },
    { start: 801 },
    { serviceName: ' ' }
  ]) {
    const hook = renderHook(() => useRuntimeCommit({ ...selected, ...override }), { wrapper });
    expect(hook.result.current).toEqual({ state: 'unverified' });
  }
  expect(read).not.toHaveBeenCalled();
});
