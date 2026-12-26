/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { describe, expect, it } from 'vitest';
import { confirmedCommit, spanRuntime } from './trace-span-runtime';

const sha = '0123456789abcdef'.repeat(2) + '01234567';
const repository = 'https://github.com/apache/hertzbeat';
const resource = { 'service.version': '2.4.1', 'vcs.repository.url.full': repository, 'vcs.ref.head.revision': sha };
const verified = { state: 'verified' as const, repository, commit: repository + '/commit/' + sha };

describe('selected span runtime', () => {
  it('uses a normalized repository name and only a confirmed link to its exact revision', () => {
    const runtime = spanRuntime({ ...resource, 'vcs.repository.url.full': repository + '.git/' })!;
    expect(runtime.repository).toEqual({ name: 'apache/hertzbeat', url: repository });
    expect(confirmedCommit(runtime, verified)).toBe(verified.commit);
    for (const state of ['idle', 'loading', 'unavailable', 'unverified'] as const) {
      expect(confirmedCommit(runtime, { ...verified, state })).toBeUndefined();
    }
    expect(confirmedCommit(runtime, { ...verified, repository: repository + '-other' })).toBeUndefined();
    for (const commit of [
      'javascript:void(0)',
      'https://example.org/apache/hertzbeat/commit/' + sha,
      repository + '/commit/' + '1'.repeat(40),
      verified.commit + '?next=other',
      verified.commit + '#extra'
    ]) {
      expect(confirmedCommit(runtime, { ...verified, commit })).toBeUndefined();
    }
  });

  it.each([
    'http://github.com/apache/hertzbeat',
    'https://name@example.org/owner/project',
    'https://example.org/owner/project?ref=main',
    'https://example.org/owner/project#main',
    'https://example.org/owner/../project',
    'https://example.org/owner/%2e%2e/project',
    'https://example.org/owner\\name/project',
    'https://github.com/owner/project/tree/main',
    'https://example.org/group/repo/-/commit/' + sha,
    'https://example.org/owner/project.git.git',
    'https://example.org:65536/owner/project',
    'https://example.org/owner/\nproject',
    'javascript:void(0)'
  ])('does not surface an unsafe repository or use it to verify a link (%s)', raw => {
    expect(spanRuntime({ 'vcs.repository.url.full': raw })).toBeUndefined();
    const runtime = spanRuntime({ ...resource, 'vcs.repository.url.full': raw })!;
    expect(runtime.repository).toBeUndefined();
    expect(confirmedCommit(runtime, verified)).toBeUndefined();
  });

  it('keeps valid independent fields without inventing a revision on aliases that disagree', () => {
    expect(spanRuntime({ 'service.version': '2.0' })?.version).toBe('2.0');
    expect(spanRuntime({ 'git.commit.sha': sha })?.commitSha).toBe(sha);
    const upper = spanRuntime({ ...resource, 'vcs.ref.head.revision': sha.toUpperCase() })!;
    expect(upper.commitSha).toBe(sha.toUpperCase());
    expect(confirmedCommit(upper, verified)).toBe(verified.commit);
    expect(spanRuntime({ 'git.commit.sha': sha, 'vcs.ref.head.revision': sha })?.commitSha).toBe(sha);
    const conflict = spanRuntime({ ...resource, 'git.commit.sha': '1'.repeat(40) })!;
    expect(conflict.commitSha).toBeUndefined();
    expect(confirmedCommit(conflict, verified)).toBeUndefined();
    expect(confirmedCommit(spanRuntime({ ...resource, 'service.version': '' })!, verified)).toBeUndefined();
  });

  it('ignores blank or malformed metadata', () => {
    expect(spanRuntime({})).toBeUndefined();
    for (const value of ['', ' ', 'main', '0'.repeat(8), 'z'.repeat(40), 'a'.repeat(41), sha + '\n']) {
      expect(spanRuntime({ 'vcs.ref.head.revision': value })).toBeUndefined();
    }
    for (const value of [' ', 'x'.repeat(513), 'v2\nthird', '2.3\u202e1.0', 'https://name@example.org/']) {
      expect(spanRuntime({ 'service.version': value })).toBeUndefined();
    }
  });
});
