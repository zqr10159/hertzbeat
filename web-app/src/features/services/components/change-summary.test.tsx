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

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { ChangeSummary } from './change-summary';
import { releases, type ChangeContext } from '../model/service-changes';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
afterEach(cleanup);
const scope = { serviceName: 'cart', environment: 'prod' };
const release = {
  ...scope,
  eventId: 'e',
  source: 'deploy',
  status: 'SUCCESS',
  rollback: false,
  version: '2.0',
  time: 233,
  commitSha: 'a'.repeat(40),
  repositoryUrl: 'https://git.example.com/shop/cart'
} as const;
const data: ChangeContext = {
  identity: scope,
  start: 200,
  end: 600,
  workspaceId: 'a',
  entityId: '3',
  events: [release],
  versions: [],
  requestGroups: [],
  deployments: [],
  telemetry: 'unavailable',
  trend: [],
  truncated: false,
  candidates: [],
  monitors: [],
  state: 'ready'
};

it('distinguishes individual runs on one trusted pipeline and flags an untrusted job', () => {
  const url = 'https://build.example.org/jobs/quote';
  const event = { ...release, pipelineId: 'quote', runUrl: url + '/12', jobUrl: url + '-other/12' };
  const settings = { locations: [], pipelines: [{ id: 'quote', url }], suggestions: [], fingerprints: [] };
  const rows = releases({ ...data, events: [event] });
  render(<ChangeSummary rows={rows} selected={rows[0]} data={data} timeZone="UTC" settings={settings} />);
  expect(screen.getByRole('link', { name: 'quote #12' })).toHaveAttribute('href', event.runUrl);
  expect(screen.queryByRole('link', { name: 'services.changes.job' })).not.toBeInTheDocument();
  expect(screen.getAllByText('services.changes.unconfirmed')).toHaveLength(2);
});

it('keeps a reported release readable without trusting links or claiming runtime observations', () => {
  const rows = releases(data);
  render(<ChangeSummary rows={rows} selected={rows[0]} data={data} timeZone="UTC" settings={undefined} />);
  expect(screen.getByText('2.0')).toBeVisible();
  expect(screen.getByText('services.changes.telemetryUnavailable')).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText('services.changes.observed')).toBeNull();
});

it('shows how the selected commit is corroborated, links directly to the diff and labels a failed attempt separately', () => {
  const event = release;
  const revision = {
    repositoryUrl: event.repositoryUrl,
    commitSha: event.commitSha,
    signals: ['logs', 'traces'] as ('logs' | 'traces')[]
  };
  const context: ChangeContext = {
    ...data,
    telemetry: 'ready',
    versions: [
      {
        version: release.version,
        firstSeen: 238,
        lastSeen: 350,
        signals: ['logs', 'traces', 'metrics'],
        revisions: [revision]
      }
    ]
  };
  const settings = {
    locations: [{ id: 'api', provider: 'gitlab' as const, repositoryUrl: event.repositoryUrl, paths: [] }],
    pipelines: [],
    suggestions: [],
    fingerprints: []
  };
  const rows = releases(context);
  const diff = event.repositoryUrl + '/-/compare/' + 'b'.repeat(40) + '..' + event.commitSha;
  const props = { rows, selected: rows[0], data: context, timeZone: 'UTC', settings, diffUrl: diff };
  const { rerender } = render(<ChangeSummary {...props} />);
  expect(screen.getByText('services.changes.commitMatch')).toBeVisible();
  expect(screen.getByRole('link', { name: 'serviceMap.context.viewGitDiff' })).toHaveAttribute('href', diff);
  rerender(<ChangeSummary {...props} selected={{ ...rows[0]!, status: 'FAILED' }} />);
  expect(screen.queryByText('services.changes.commitMatch')).toBeNull();
  expect(screen.getByText('services.changes.attemptOnly')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'serviceMap.context.viewGitDiff' })).toBeNull();
});
