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

import { expect, it } from 'vitest';
import { deliveryEventExample, planDeliveryEdit, type DeliverySettings } from './delivery-settings';

const repository = {
  id: 'repo-1',
  provider: 'github',
  repositoryUrl: 'https://github.com/team/app',
  paths: ['app']
} as const;
const settings: DeliverySettings = {
  locations: [{ ...repository, paths: ['app'] }],
  pipelines: [{ id: 'release', url: 'https://ci.example.org/team/release' }],
  suggestions: [{ repositoryUrl: 'https://github.com/team/unverified', paths: [] }],
  fingerprints: ['unverified']
};

it('retains the original location ID and all trusted pipelines, never copying suggestions into a write', () => {
  const edit = {
    ...repository,
    kind: 'repository',
    repositoryUrl: '  https://GitHub.com/team/new.git/  ',
    paths: '  web/**  \r\n\n api/src '
  } as const;
  expect(planDeliveryEdit(settings, edit)).toEqual({
    update: {
      locations: [{ ...repository, repositoryUrl: 'https://github.com/team/new', paths: ['web/**', 'api/src'] }],
      pipelines: settings.pipelines
    }
  });
  expect(planDeliveryEdit(settings, { kind: 'removeLocation', id: repository.id })).toEqual({ removeId: 'repo-1' });
});

it('omits a new location ID, supports a whole repository, and updates pipelines by their original ID', () => {
  const location = { provider: 'gitlab', repositoryUrl: 'https://git.example.org/group/nested/app' } as const;
  expect(planDeliveryEdit(settings, { ...location, kind: 'repository', paths: '' })).toEqual({
    update: { locations: [...settings.locations, { ...location, paths: [] }], pipelines: settings.pipelines }
  });
  const pipeline = { id: 'prod', url: 'https://ci.example.org/jobs/prod' };
  expect(planDeliveryEdit(settings, { ...pipeline, originalId: 'release', kind: 'pipeline' })).toEqual({
    update: { locations: settings.locations, pipelines: [pipeline] }
  });
  expect(planDeliveryEdit(settings, { kind: 'removePipeline', id: 'release' })).toEqual({
    update: { locations: settings.locations, pipelines: [] }
  });
});

it.each([
  'http://git.example.org/team/app',
  'https://a@host/team/app',
  'https://git/team/app?x=1',
  'https://git/team/app#x',
  'https://git/team%2fapp',
  'https://git.example.org:0/team/app',
  'https://git.example.org/team//app',
  'https://git.example.org./team/app',
  'https://git.example.org/team/app+secret',
  'https://git/team/../admin/app'
])('rejects unsafe locations and pipeline prefixes before sending %s', url => {
  expect(planDeliveryEdit(settings, { kind: 'pipeline', id: 'prod', url })).toEqual({ error: 'invalidUrl' });
  expect(planDeliveryEdit(settings, { kind: 'repository', repositoryUrl: url, provider: 'gitlab', paths: '' })).toEqual(
    { error: 'invalidUrl' }
  );
});

it('rejects unsafe paths, overlong lists, and duplicate normalized URLs or pipeline IDs', () => {
  const edit = { kind: 'repository', ...repository, paths: '' } as const;
  for (const paths of [
    '/root',
    'app/../etc',
    'dir\\child',
    'a'.repeat(513),
    Array.from({ length: 33 }, (_, i) => 'dir' + i).join('\n')
  ]) {
    expect(planDeliveryEdit(settings, { ...edit, paths })).toEqual({ error: 'invalidPaths' });
  }
  expect(
    planDeliveryEdit(settings, {
      kind: 'repository',
      provider: 'github',
      repositoryUrl: repository.repositoryUrl + '.git',
      paths: ''
    })
  ).toEqual({ error: 'duplicateRepository' });
  expect(planDeliveryEdit(settings, { kind: 'pipeline', id: 'release', url: 'https://build.example.org/job' })).toEqual(
    { error: 'duplicatePipeline' }
  );
});

it('matches provider-specific project paths, case-insensitive repository uniqueness and ID rules', () => {
  const edit = { kind: 'repository', provider: 'github', paths: 'scripts/[a-z]*/**\napps/{one,two}/src' } as const;
  for (const repositoryUrl of [
    'https://gitlab.com/team/web',
    'https://git.example.org/a/b/c',
    'https://github.com/team/-'
  ]) {
    expect(planDeliveryEdit(settings, { ...edit, repositoryUrl })).toEqual({ error: 'invalidUrl' });
  }
  expect(planDeliveryEdit(settings, { ...edit, repositoryUrl: 'https://github.com/TEAM/App' })).toEqual({
    error: 'duplicateRepository'
  });
  expect(planDeliveryEdit(settings, { ...edit, repositoryUrl: 'https://github.com/team/web' })).toHaveProperty(
    'update'
  );
  for (const id of ['/', 'a//b', 'a..b', 'a?key', 'x'.repeat(129)]) {
    expect(planDeliveryEdit(settings, { kind: 'pipeline', id, url: 'https://ci.example.org' })).toEqual({
      error: 'invalidId'
    });
  }
});

it('includes only the exact service identity as shell-quoted JSON and uses the CI secret placeholder', () => {
  const example = deliveryEventExample('/api/delivery/events', {
    serviceName: "team's $(date)",
    serviceNamespace: 'shop',
    environment: 'prod',
    ...{ workspaceId: 'private-workspace', monitors: [{ id: '8', name: 'monitor' }] }
  });
  expect(example).toContain('Authorization: Bearer ${HERTZBEAT_TOKEN}');
  expect(example).toContain('/api/delivery/events');
  expect(example).toContain('--request POST');
  expect(example).toContain(`"serviceName":"team'\\''s $(date)"`);
  expect(example).toContain('"serviceNamespace":"shop"');
  expect(example).toContain('"environment":"prod"');
  expect(example).not.toMatch(/private-workspace|monitor|\?token/);
  expect(deliveryEventExample('/api/delivery/events', { serviceName: 'cart' })).not.toMatch(
    /serviceNamespace|environment/
  );
});
