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
import { rollbackPair, phaseEvidence, phaseQuery } from './rollback-evidence';
import { releases, type DeploymentEvent, type ChangeContext, type ObservedRelease } from './service-changes';

const identity = { serviceName: 'cart', serviceNamespace: 'shop', environment: 'prod' };
const original: DeploymentEvent = {
  ...identity,
  source: 'ci',
  version: '1.1',
  status: 'SUCCESS',
  time: 100,
  eventId: '1',
  rollback: false,
  repositoryUrl: 'https://git.example/shop/cart',
  commitSha: 'a'.repeat(40),
  artifact: 'sha256:' + '1'.repeat(64)
};
const before = {
  ...original,
  eventId: '2',
  version: '1.2',
  time: 220,
  commitSha: 'b'.repeat(40),
  artifact: 'sha256:' + '2'.repeat(64)
};
const after = { ...original, eventId: '3', time: 320, rollback: true };
const later = { ...before, eventId: '4', time: 380 };
const context: ChangeContext = {
  workspaceId: 'acme',
  entityId: '12',
  state: 'ready',
  identity,
  start: 120,
  end: 500,
  events: [after, before],
  previous: original,
  versions: [],
  deployments: [],
  candidates: [],
  monitors: [],
  trend: [],
  truncated: false,
  telemetry: 'ready'
};
function pair(values: Partial<ChangeContext> = {}, eventId = '2') {
  const data = { ...context, ...values };
  const rows = releases(data);
  return rollbackPair(
    data,
    rows,
    rows.find(row => row.event?.eventId === eventId)
  );
}
const restored: ObservedRelease = {
  version: '1.1',
  firstSeen: 325,
  lastSeen: 390,
  signals: ['traces'],
  revisions: [{ repositoryUrl: original.repositoryUrl!, commitSha: original.commitSha!, signals: ['traces'] }]
};
const observed: ChangeContext = {
  ...context,
  start: 321,
  previous: after,
  events: [],
  trend: [
    { time: 325, errors: 0, requests: 3 },
    { time: 390, errors: 0, requests: 18 }
  ],
  versions: [restored, { ...restored, version: '1.2', signals: ['metrics'], revisions: [] }]
};

describe('rollback evidence', () => {
  it('selects the same adjacent successes from either side, excludes cutovers and stops before the next success', () => {
    const events = [later, after, { ...before, eventId: 'f', time: 301, status: 'FAILED' as const }, before];
    const plan = pair({ events })!;
    expect(plan).toEqual(pair({ events }, '3'));
    expect(plan.before).toMatchObject({ start: 221, end: 319, row: { event: before } });
    expect(plan.after).toMatchObject({ start: 321, end: 379, row: { event: after } });
    expect(plan.restoredArtifact).toBe(true);
    expect(phaseQuery(plan.after)).toEqual({ ...identity, observed: true, start: 321, end: 379 });
    expect(pair({ events }, '4')).toBeUndefined();
    expect(pair({ events }, 'f')).toBeUndefined();
  });

  it('never skips a successful change, simultaneous release, missing event, unscoped or truncated result', () => {
    for (const other of [
      { ...before, time: 254 },
      { ...before, time: 320 },
      { ...before, time: 220 }
    ])
      expect(pair({ events: [after, { ...other, eventId: 'x' }, before] })).toBeUndefined();
    expect(pair({ events: [before, { ...after, rollback: false }] })).toBeUndefined();
    expect(pair({ deployments: [{ time: 251, version: '1.2' }] })).toBeUndefined();
    expect(pair({ identity: null })).toBeUndefined();
    expect(pair({ truncated: true })).toBeUndefined();
    expect(pair({ events: [after, { ...before, environment: 'dev' }] })).toBeUndefined();
  });

  it('clips the window and refuses to infer a restored artifact from a version, name, or commit alone', () => {
    expect(pair({ start: 245, end: 322, previous: before, events: [after] })?.before.start).toBe(245);
    for (const previous of [
      { ...original, artifact: 'cart-v1.1.jar' },
      { ...original, commitSha: 'b'.repeat(40) },
      { ...original, version: before.version },
      { ...original, repositoryUrl: 'https://git.example/other/cart' },
      null
    ])
      expect(pair({ previous })?.restoredArtifact).toBe(false);
    const named = { ...after, artifact: 'cart-v1.1.jar' };
    expect(
      pair({ previous: { ...original, artifact: named.artifact }, events: [before, named] })?.restoredArtifact
    ).toBe(false);
    expect(phaseQuery(pair({ end: 321 })!.after)).toBeUndefined();
    expect(phaseQuery(pair({ events: [before, { ...after, commitSha: null }] })!.after)).toBeUndefined();
  });

  it('only counts requests in the exact interval, ignoring late metrics from the old version', () => {
    const phase = pair()!.after;
    expect(phaseEvidence(phase, observed)).toEqual({ kind: 'measured', requests: 21, errors: 0 });
    const persistent = { ...observed, trend: [{ time: 340, requests: 7, errors: 2 }] };
    expect(phaseEvidence(phase, persistent)).toEqual({ kind: 'measured', requests: 7, errors: 2 });
    expect(phaseEvidence(phase, { ...observed, trend: [] }).kind).toBe('noRequests');
  });

  it('withholds results on stale or mixed traffic, wrong revision, missing evidence and unavailable telemetry', () => {
    const phase = pair()!.after;
    const invalid: Partial<ChangeContext>[] = [
      { truncated: true },
      { telemetry: 'unavailable' },
      { workspaceId: 'other' },
      { entityId: 'other' },
      { identity: { ...identity, environment: 'dev' } },
      { start: 330 },
      { end: 390 },
      { previous: { ...after, source: 'other' } },
      { previous: { ...after, eventId: 'retry' } },
      { previous: { ...after, commitSha: before.commitSha } },
      { previous: null },
      { events: [later] },
      { deployments: [{ time: 375 }] },
      { versions: [] },
      { versions: [restored, { ...restored, version: '1.2' }] },
      { versions: [{ ...restored, revisions: [] }] },
      { versions: [{ ...restored, revisions: [{ ...restored.revisions[0]!, signals: ['logs'] }] }] },
      { versions: [{ ...restored, revisions: [{ ...restored.revisions[0]!, commitSha: before.commitSha }] }] },
      {
        versions: [
          {
            ...restored,
            revisions: [...restored.revisions, { ...restored.revisions[0]!, commitSha: before.commitSha }]
          }
        ]
      }
    ];
    for (const fields of invalid) expect(phaseEvidence(phase, { ...observed, ...fields }).kind).not.toBe('measured');
  });
});
