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

import { expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { readIssueSuspect } from './log-issue-suspect';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn() }));

function read(range: unknown, width = 40) {
  vi.mocked(apiMessageGet).mockResolvedValueOnce({
    state: 'matched',
    release: '2.1',
    commit: 'b'.repeat(width),
    revision: 'a'.repeat(width),
    path: 'src/quote.ts',
    line: 10,
    uid: 'first-error',
    firstNs: '1500000000',
    authored: '1970-01-01T00:00:00Z',
    nearby: ['c'.repeat(width)],
    comparison: {
      state: 'changed',
      repositoryUrl: 'https://git.example.org/team/app',
      source: 'ci',
      eventId: '2',
      baselineVersion: '2.0',
      baselineRevision: 'd'.repeat(width),
      baselineSource: 'ci',
      baselineEventId: '1',
      range
    }
  });
  return readIssueSuspect('/suspect-commit', new AbortController().signal);
}

it.each([40, 64])(
  'preserves the server order of up to 20 full %i-digit commits and ignores supplied links',
  async width => {
    const commits = Array.from({ length: 20 }, (_, index) => (100 - index).toString(16).padStart(width, '0'));
    const range = { commits, truncated: true };
    const result = await read({ ...range, href: 'https://untrusted.invalid/repo' }, width);
    expect(result.state === 'matched' && result.comparison?.range).toEqual(range);
  }
);

it('keeps a missing range distinct from a complete empty non-merge list', async () => {
  const missing = await read(undefined);
  expect(missing.state === 'matched' && missing.comparison?.range).toBeUndefined();
  const range = { commits: [], truncated: false };
  const empty = await read(range);
  expect(empty.state === 'matched' && empty.comparison?.range).toEqual(range);
});

it.each([
  { commits: ['abc'], truncated: false },
  { commits: ['A'.repeat(40)], truncated: false },
  { commits: ['a'.repeat(64)], truncated: false },
  { commits: ['d'.repeat(40)], truncated: false },
  { commits: ['a'.repeat(40), 'a'.repeat(40)], truncated: false },
  { commits: Array.from({ length: 21 }, (_, index) => index.toString(16).padStart(40, '0')), truncated: true },
  { commits: ['a'.repeat(40)], truncated: 'false' },
  { commits: ['a'.repeat(40)] }
])('rejects an invalid release range %# before presenting a count', async range => {
  await expect(read(range)).rejects.toThrow();
});
