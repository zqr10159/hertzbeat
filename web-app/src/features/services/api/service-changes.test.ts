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
import { parseChanges, changesParams } from './service-changes';

const query = {
  observed: true,
  serviceName: 'checkout',
  serviceNamespace: 'shop',
  environment: 'prod',
  start: 100,
  end: 500
};
const identity = { serviceName: 'checkout', serviceNamespace: 'shop', environment: 'prod' };
const event = {
  ...identity,
  eventId: '44',
  source: 'ci',
  time: 200,
  version: '2.0',
  status: 'SUCCESS',
  rollback: false
};
const data = {
  workspaceId: 'abc',
  start: 100,
  end: 500,
  state: 'ready',
  identity,
  candidates: [],
  entityId: '13',
  events: [event],
  versions: [],
  trend: [],
  requestGroups: [],
  deployments: [],
  telemetry: 'unavailable',
  monitors: [],
  truncated: false
};

describe('changes boundary', () => {
  it('accepts scoped SERVER failure examples only with their request group', () => {
    const sample = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), sampleTime: 301 };
    const group = {
      version: '2.0',
      requests: 3,
      errors: 1,
      sample,
      repositoryUrl: 'https://git.example/acme/shop',
      commitSha: 'a'.repeat(40)
    };
    const read = (requestGroups: unknown) => parseChanges({ ...data, telemetry: 'ready', requestGroups }, query, 'abc');
    expect(read([group]).requestGroups).toEqual([group]);
    expect(read([{ requests: 2, errors: 0 }]).requestGroups[0]?.requests).toBe(2);
    for (const patch of [
      { errors: 0 },
      { errors: 4 },
      { requests: 0 },
      { commitSha: null },
      { repositoryUrl: null },
      { repositoryUrl: 'https://user@git.example/acme/shop' },
      { commitSha: 'a'.repeat(8) },
      { sample: { ...sample, sampleTime: 99 } },
      { sample: { ...sample, spanId: 'bogus' } },
      { sample: { ...sample, traceId: '0'.repeat(32) } }
    ])
      expect(() => read([{ ...group, ...patch }])).toThrow();
    expect(() => read([group, group])).toThrow();
    expect(() => read(undefined)).toThrow();
  });
  it('accepts deploys without telemetry and refuses data from a different workspace, time or environment', () => {
    expect(parseChanges(data, query, 'abc').events[0]?.version).toEqual('2.0');
    for (const patch of [
      { workspaceId: 'other' },
      { end: 800 },
      { identity: { ...identity, environment: 'test' } },
      { events: [{ ...event, serviceName: 'other' }] },
      { events: [{ ...event, time: 501 }] },
      { previous: event },
      { trend: [{ time: 400, requests: 12, errors: 15 }] },
      { state: 'ambiguous' }
    ]) {
      expect(() => parseChanges({ ...data, ...patch }, query, 'abc')).toThrow();
    }
  });
  it('only accepts well-scoped signal observations and complete safe revisions', () => {
    const item = { version: 'v1', firstSeen: 121, lastSeen: 400, signals: ['logs'], revisions: [] };
    const parse = (row: unknown) => parseChanges({ ...data, versions: [row] }, query, 'abc');
    const source = { repositoryUrl: 'https://git.example.net/shop/cart', commitSha: 'e'.repeat(40), signals: ['logs'] };
    expect(parse({ ...item, revisions: [source] }).versions[0]?.signals).toEqual(['logs']);
    for (const changes of [
      { signals: [] },
      { signals: ['unsupported'] },
      { signals: ['logs', 'logs'] },
      { firstSeen: 4000 },
      { revisions: [{ ...source, signals: ['metrics'] }] },
      { revisions: [{ ...source, commitSha: 'deadbee' }] },
      { revisions: [{ ...source, repositoryUrl: 'https://secret@example.net/shop/cart' }] }
    ]) {
      expect(() => parse({ ...item, ...changes })).toThrow();
    }
  });
  it('does not let a missing observed dimension expand to every environment', () => {
    const noEnvironment = { ...query, environment: undefined };
    expect(() => parseChanges(data, noEnvironment, 'abc')).toThrow();
    expect(changesParams(noEnvironment)).not.toContain('environment=');
    expect(changesParams({ ...query, end: 1 })).toBeUndefined();
    expect(changesParams({ start: 100, end: 500 })).toBeUndefined();
  });
});
