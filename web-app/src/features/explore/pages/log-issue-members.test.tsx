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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { exploreServiceState } from '@/shared/navigation/service-return-state';
import { buildServicesPath } from '@/shared/navigation/services-path';
import { parseExploreQuery } from '../model/explore-url-model';
import { LogIssueMembers } from './log-issue-members';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./log-issue-triage', () => ({ LogIssueTriage: () => null }));
vi.mock('../controller/use-log-error-issues', () => ({
  useLogIssueMembers: () => ({
    data: { state: 'ready', occurrences: 1, items: [{ destination: 'ready', uid: 'member', nanos: '1256000000' }] }
  })
}));
vi.mock('../controller/use-log-issue-suspect', () => ({
  useLogIssueSuspect: () => ({
    data: {
      state: 'matched',
      uid: 'suspect',
      firstNs: '1256000000',
      release: '1.0',
      revision: 'a'.repeat(40),
      commit: 'b'.repeat(40),
      authored: '1970-01-01T00:00:01Z',
      nearby: [],
      path: 'app.js',
      line: 4
    }
  })
}));
afterEach(cleanup);

const scope = { start: 1000, end: 5000, timeZone: 'UTC' };
const origin = { kind: 'alert', alertId: 12, returnTo: '/alerts', ...scope };
const count = { unique: 0, unidentified: 1 };
const issue = {
  id: 'issue',
  service: 'checkout',
  occurrences: 1,
  users: count,
  sessions: count,
  firstNs: '1256000000',
  lastNs: '1256000000',
  frame: null,
  explicitFingerprint: null,
  type: null,
  message: null
};
const request = { actor: { workspaceId: 'team', username: 'reviewer' }, scope: '/logs', revision: 0 };

it.each(['member', 'suspect'])('keeps the original investigation through the %s log and resolved list', async uid => {
  const source = { ...scope, monitorId: '7', section: 'changes', resolve: true, anchor: 1100 } as const;
  const service = { ...scope, serviceName: 'checkout', environment: 'prod' };
  const servicesReturnTo = buildServicesPath({
    ...service,
    section: 'changes',
    observed: true,
    insightSource: 'logs',
    anchor: 1100
  });
  const { pathname, search } = new URL(buildServicesPath(source), 'https://hertzbeat.local');
  const router = createMemoryRouter(
    [
      {
        path: pathname,
        element: (
          <LogIssueMembers
            issue={issue}
            request={request}
            filters={{ filter: '', release: '', order: 'count' }}
            query={{ ...service, servicesReturnTo, signal: 'logs', timeRange: 'last-30m', logAggregation: 'patterns' }}
            close={vi.fn()}
          />
        )
      },
      { path: '/explore', element: <output>sample</output> }
    ],
    { initialEntries: [{ pathname, search, state: { serviceInvestigation: origin } }] }
  );
  render(<RouterProvider router={router} />);
  if (uid === 'suspect') fireEvent.click(screen.getByText('explore.logIssues.suspect.title'));
  const name = uid === 'suspect' ? 'explore.logIssues.suspect.viewSample' : /00:00:01/;
  fireEvent.click(await screen.findByRole('link', { name }));
  await screen.findByText('sample');
  const location = router.state.location;
  const record = parseExploreQuery(new URLSearchParams(location.search));
  const back = buildServicesPath({ ...source, insightSource: 'logs' });
  expect(record).toMatchObject({ ...scope, logRecordUid: uid, servicesReturnTo: back });
  const list = record.returnTo!;
  expect(parseExploreQuery(new URL(list, 'https://hertzbeat.local').searchParams)).toMatchObject({
    ...service,
    servicesReturnTo: back
  });
  const owner = JSON.stringify([null, null]);
  const state = exploreServiceState(location.pathname + location.search, list, location.state, owner);
  expect(exploreServiceState(list, back, state, owner)).toMatchObject({ serviceInvestigation: origin });
});
