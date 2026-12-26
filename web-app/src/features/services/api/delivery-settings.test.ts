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

import { beforeEach, expect, it, vi } from 'vitest';
import { apiMessageDelete, apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import {
  deleteDeliveryLocation,
  deliverySettingsEndpoint,
  readDeliverySettings,
  writeDeliverySettings
} from './delivery-settings';

vi.mock('@/core/http/api-message', () => ({
  apiMessageGet: vi.fn(),
  apiMessagePut: vi.fn(),
  apiMessageDelete: vi.fn()
}));

const signal = new AbortController().signal;
const entity = '9007199254740993';
const path = '/api/entities/9007199254740993/code-locations';
const location = {
  id: 'repo-1',
  provider: 'gitlab',
  repositoryUrl: 'https://git.example.org/team/app',
  paths: ['web']
} as const;
const settings = {
  revision: 'a'.repeat(64),
  locations: [{ ...location, paths: ['web'] }],
  pipelines: [{ id: 'build', url: 'https://ci.example.org/team' }],
  suggestions: [{ repositoryUrl: 'https://github.com/team/mobile', paths: [] }],
  fingerprints: ['team/app']
};

beforeEach(() => vi.resetAllMocks());

it('only routes settings requests to positive decimal entity IDs', () => {
  expect(deliverySettingsEndpoint(entity)).toBe(path);
  for (const id of ['', '0', '-1', '1.0', '1?other', '1/2']) expect(() => deliverySettingsEndpoint(id)).toThrow();
});

it('keeps the entity ID lossless and sends the draft revision only in the conditional header', async () => {
  const saved = { ...settings, revision: 'b'.repeat(64) };
  const removed = { ...settings, revision: 'c'.repeat(64), locations: [] };
  vi.mocked(apiMessageGet).mockResolvedValue(settings);
  vi.mocked(apiMessagePut).mockResolvedValue(saved);
  vi.mocked(apiMessageDelete).mockResolvedValue(removed);
  expect(await readDeliverySettings(entity, signal)).toEqual(settings);
  expect(apiMessageGet).toHaveBeenCalledWith(path, { signal });
  expect(await writeDeliverySettings(entity, settings, settings.revision)).toEqual(saved);
  expect(apiMessagePut).toHaveBeenCalledWith(
    path,
    { locations: settings.locations, pipelines: settings.pipelines },
    { headers: { 'If-Match': '"' + settings.revision + '"' } }
  );
  expect(await deleteDeliveryLocation(entity, 'repo-1', saved.revision)).toEqual(removed);
  expect(apiMessageDelete).toHaveBeenCalledWith(path + '/repo-1', {
    headers: { 'If-Match': '"' + saved.revision + '"' }
  });
});

it('rejects invalid revision values before sending a mutation', async () => {
  for (const revision of ['', '*', 'a'.repeat(63), 'A'.repeat(64), settings.revision + '"\r\nOther: value']) {
    await expect(writeDeliverySettings(entity, settings, revision)).rejects.toThrow();
    await expect(deleteDeliveryLocation(entity, location.id, revision)).rejects.toThrow();
  }
  expect(apiMessagePut).not.toHaveBeenCalled();
  expect(apiMessageDelete).not.toHaveBeenCalled();
});

it.each([
  { revision: undefined },
  { revision: 'untrusted' },
  { pipelines: undefined },
  { locations: [{ ...location, provider: 'unknown' }] },
  { locations: [{ ...location, repositoryUrl: 'https://github.com/team/app' }] },
  { fingerprints: ['build?key'] },
  { pipelines: [{ id: 'build//a', url: 'https://ci.example.org' }] },
  { locations: [location, location] },
  { pipelines: [{ id: 'build', url: 'https://user@ci.example.org/team' }] },
  { locations: [{ ...location, repositoryUrl: 'https://git.example.org/team/app?key=private' }] },
  { suggestions: [{ repositoryUrl: 'javascript:void(0)', paths: [] }] }
])('rejects malformed settings instead of treating them as trusted or empty', async fields => {
  vi.mocked(apiMessageGet).mockResolvedValue({ ...settings, ...fields });
  await expect(readDeliverySettings(entity, signal)).rejects.toThrow();
});

it.each(['git', 'gitea'])('accepts confirmed %s locations without changing the pipeline', async provider => {
  const row = { ...location, provider, repositoryUrl: 'https://scm.example.com/team/shop' };
  const snapshot = { ...settings, locations: [row] };
  vi.mocked(apiMessageGet).mockResolvedValueOnce(snapshot);
  await expect(readDeliverySettings(entity, new AbortController().signal)).resolves.toEqual(snapshot);
});

it('accepts the full range of location IDs and pipeline fingerprints from the settings API', async () => {
  const value = {
    ...settings,
    locations: [{ ...location, id: 'team.ui-1' }],
    fingerprints: ['buildkite:checkout', 'ci/release@prod']
  };
  vi.mocked(apiMessageGet).mockResolvedValue(value);
  await expect(readDeliverySettings(entity, signal)).resolves.toEqual(value);
});

it('validates mutation responses and refuses unsafe path identifiers before sending', async () => {
  vi.mocked(apiMessageDelete).mockResolvedValue(null);
  vi.mocked(apiMessagePut).mockResolvedValue({ locations: [] });
  await expect(deleteDeliveryLocation(entity, '..', settings.revision)).rejects.toThrow();
  await expect(writeDeliverySettings('../0', settings, settings.revision)).rejects.toThrow();
  expect(apiMessageDelete).not.toHaveBeenCalled();
  expect(apiMessagePut).not.toHaveBeenCalled();
  await expect(deleteDeliveryLocation(entity, location.id, settings.revision)).rejects.toThrow();
  await expect(writeDeliverySettings(entity, settings, settings.revision)).rejects.toThrow();
});
