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
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { useChangeInsights } from './use-service-insights';

vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session: { workspaceId: 'shop' } }) }));
vi.mock('@/core/http/api-message', async original => ({
  ...(await original<typeof import('@/core/http/api-message')>()),
  apiMessageGet: vi.fn()
}));

const query = { serviceName: 'checkout', observed: true, start: 1000, end: 5000, anchor: 2500, timeZone: 'UTC' };
const origin = {
  kind: 'alert',
  alertId: 7,
  returnTo: '/alerts',
  start: 1000,
  end: 5000,
  timeZone: 'UTC',
  evidenceEnd: 2999
};
const read = vi.mocked(apiMessageGet);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function open(state: typeof origin, unavailable = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const entries = [{ pathname: '/observability/services', state: { serviceInvestigation: state } }];
  const ends: number[] = [];
  read.mockImplementation(path => {
    if (!path.includes('/context/insights?')) return Promise.resolve({});
    const end = Number(new URL(path, 'https://example.test').searchParams.get('end'));
    ends.push(end);
    if (unavailable && end !== query.end) return Promise.reject(new Error('No bounded comparison'));
    return Promise.resolve({ start: 1000, end, requests: 4, comparableGroups: 0, totalFindings: 0, findings: [] });
  });
  const hook = renderHook((atAlert: boolean) => useChangeInsights(query, 'shop', atAlert), {
    initialProps: true,
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={entries}>{children}</MemoryRouter>
      </QueryClientProvider>
    )
  });
  return { ...hook, ends };
}

it('keeps the full trace explorer when the alert comparison is restricted and restores it on manual selection', async () => {
  const { result, rerender, ends } = open(origin);
  await waitFor(() => expect(result.current.impact).toMatchObject({ kind: 'ready', data: { end: 2999 } }));
  expect(result.current.result).toMatchObject({ kind: 'ready', data: { end: 5000 } });
  expect(ends.sort((a, b) => a - b)).toEqual([2999, 5000]);
  rerender(false);
  expect(result.current.impact).toBe(result.current.result);
});

it('never substitutes full-window failures for an unavailable pre-recovery comparison', async () => {
  const { result } = open(origin, true);
  await waitFor(() => expect(result.current.result.kind).toBe('ready'));
  await waitFor(() => expect(result.current.impact.kind).toBe('error'));
});

it.each([{ start: 500 }, { end: 5100 }, { evidenceEnd: 2499 }, { evidenceEnd: 5000 }, { evidenceEnd: 5200 }])(
  'ignores an unrelated or unbounded alert cutoff %o',
  async override => {
    const { result, ends } = open({ ...origin, ...override });
    await waitFor(() => expect(result.current.result.kind).toBe('ready'));
    expect(result.current.impact).toBe(result.current.result);
    expect(ends).toEqual([5000]);
  }
);
