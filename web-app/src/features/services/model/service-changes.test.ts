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

import { describe, expect, it } from 'vitest';
import { releases, selectRelease, versionEvidence, type ChangeContext, type DeploymentEvent } from './service-changes';
import { deliveryLinks, versionDiff } from './delivery-links';
import type { DeliverySettings } from './delivery-settings';

const identity = { serviceName: 'checkout', environment: 'prod' };
const repo = 'https://git.example.com/shop/checkout';
const pipeline = 'https://build.example.com/job/checkout';
const settings: DeliverySettings = {
  locations: [{ id: '1', provider: 'gitlab', repositoryUrl: repo, paths: ['app'] }],
  pipelines: [{ id: 'build', url: pipeline }],
  suggestions: [],
  fingerprints: []
};
const deployed: DeploymentEvent = {
  ...identity,
  source: 'ci',
  eventId: '22',
  time: 250,
  version: '2.0',
  status: 'SUCCESS',
  rollback: false,
  commitSha: 'a'.repeat(40),
  repositoryUrl: repo,
  pullRequest: '25',
  pipelineId: 'build',
  runUrl: pipeline + '/44'
};
const previous = { ...deployed, eventId: '21', time: 180, version: '1.0', commitSha: 'b'.repeat(40) };
const context: ChangeContext = {
  workspaceId: 'abc',
  state: 'ready',
  identity,
  start: 200,
  end: 500,
  telemetry: 'ready',
  entityId: '13',
  candidates: [],
  events: [deployed],
  previous,
  versions: [{ version: '2.0', firstSeen: 260, lastSeen: 400, signals: ['traces'], revisions: [] }],
  deployments: [],
  trend: [],
  monitors: [],
  truncated: false
};

describe('release investigation', () => {
  it('uses an earlier success at the alert instant and never substitutes a later release or a failed attempt', () => {
    const rows = releases({
      ...context,
      events: [deployed, { ...deployed, eventId: '23', time: 300, status: 'FAILED' }]
    });
    expect(selectRelease(rows, 240)?.event).toEqual(previous);
    expect(selectRelease(rows, 250)?.event).toEqual(deployed);
    expect(selectRelease(rows, 500)?.event).toEqual(deployed);
    expect(selectRelease(rows, 500, rows[0]!.key)?.event?.status).toBe('FAILED');
    expect(selectRelease(rows, 100)).toBeUndefined();
  });
  it('does not silently replace a missing explicit selection or a truncated interval with an older success', () => {
    const rows = releases(context);
    expect(selectRelease(rows, 500, 'missing')).toBeUndefined();
    expect(selectRelease(rows, 240, undefined, true)).toBeUndefined();
    expect(selectRelease(rows, 240, rows[1]!.key, true)?.event).toEqual(previous);
  });
  it('does not choose a winner when two different successful versions have the same timestamp', () => {
    const other: DeploymentEvent = { ...deployed, eventId: 'other', version: '3.0' };
    const rows = releases({ ...context, events: [deployed, other] });
    expect(selectRelease(rows, 500)).toBeUndefined();
    expect(selectRelease(rows, 500, rows[1]!.key)?.event).toEqual(other);
  });
  it('requires an explicit choice for simultaneous releases even if their version tags match', () => {
    const rebuild = { ...deployed, eventId: 'rebuild', commitSha: 'f'.repeat(40), runUrl: pipeline + '/45' };
    for (const events of [
      [deployed, rebuild],
      [rebuild, deployed]
    ]) {
      const rows = releases({ ...context, events });
      expect(selectRelease(rows, deployed.time)).toBeUndefined();
      expect(selectRelease(rows, deployed.time, rows[0]!.key)?.event).toEqual(events[0]);
    }
  });
  it('keeps OTLP events navigable and separate from span observations', () => {
    const rows = releases({
      ...context,
      events: [],
      previous: null,
      deployments: [{ time: 220, version: '1.2', logUid: 'id' }]
    });
    expect(rows).toHaveLength(1);
    expect(selectRelease(rows, 250)?.logUid).toEqual('id');
    expect(versionEvidence(rows[0], rows, context.versions)).toBe('unobserved');
  });
  it('distinguishes observed versions from multiple possible revisions', () => {
    const rows = releases({ ...context, events: [deployed, { ...previous, time: 221, version: '2.0' }] });
    expect(versionEvidence(rows[0], rows, context.versions)).toBe('ambiguous');
    expect(versionEvidence(rows[0], rows.slice(0, 1), context.versions)).toBe('observed');
    expect(versionEvidence(rows[0], rows.slice(0, 1), [])).toBe('unobserved');
  });
  it('requires a single revision across the release and runtime and never turns a signal into a deployment', () => {
    const rows = releases(context);
    const versions: ChangeContext['versions'] = [
      { ...context.versions[0]!, revisions: [{ commitSha: 'f'.repeat(40), repositoryUrl: repo, signals: ['traces'] }] }
    ];
    expect(versionEvidence(rows[0], rows, versions)).toBe('ambiguous');
    expect(versionDiff(rows, settings, '1.0', '2.0', versions)).toBeUndefined();
    expect(releases({ ...context, events: [], previous: null, versions })).toHaveLength(0);
    const matching = { commitSha: deployed.commitSha!, repositoryUrl: repo };
    versions[0]!.revisions = [{ ...matching, signals: ['traces'] }];
    expect(versionEvidence(rows[0], rows, versions)).toBe('observed');
    expect(versionDiff(rows, settings, '1.0', '2.0', versions)).toContain('/-/compare/');
  });
  it('never converts an unconfirmed origin into an external link', () => {
    expect(deliveryLinks(deployed, undefined)).toEqual({});
    expect(
      deliveryLinks({ ...deployed, repositoryUrl: repo + '-evil', runUrl: pipeline + '-evil/42' }, settings).commit
    ).toBeUndefined();
    for (const runUrl of [
      pipeline + '-evil/42',
      pipeline + '/../other',
      pipeline + '/%2e%2e/other',
      pipeline + '/42?token=secret',
      pipeline + '/42%23secret',
      pipeline + '/42%3Ftoken',
      pipeline + '/build//other',
      pipeline + '/build;redirect=other',
      'javascript:alert(1)'
    ]) {
      expect(deliveryLinks({ ...deployed, runUrl }, settings).run).toBeUndefined();
    }
    expect(deliveryLinks({ ...deployed, commitSha: 'abc1234' }, settings).commit).toBeUndefined();
  });
  it('builds provider-specific Git links and compares only unambiguous deploys of the same repository', () => {
    const rows = releases(context);
    expect(deliveryLinks(deployed, settings)).toMatchObject({
      commit: repo + '/-/commit/' + deployed.commitSha,
      request: repo + '/-/merge_requests/25',
      run: deployed.runUrl
    });
    expect(versionDiff(rows, settings, '1.0', '2.0', context.versions)).toBe(
      repo + '/-/compare/' + previous.commitSha + '...' + deployed.commitSha
    );
    expect(
      versionDiff(
        [...rows, { ...rows[0]!, event: { ...deployed, commitSha: 'c'.repeat(40) } }],
        settings,
        '1.0',
        '2.0',
        context.versions
      )
    ).toBeUndefined();
    expect(versionDiff(rows, undefined, '1.0', '2.0', context.versions)).toBeUndefined();
  });
});
