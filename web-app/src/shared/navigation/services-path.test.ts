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
import {
  buildServicesPath,
  canonicalServicesReturnPath,
  parseServicesQuery,
  servicesExactWindow
} from './services-path';
const scope = { start: 1000, end: 61000, timeZone: 'UTC', search: 'checkout', environmentFilter: 'prod', pageIndex: 2 };
describe('service directory route enums', () => {
  it.each([{ view: 'unknown' }, { sort: 'risk' }, { order: 'down' }])(
    'normalizes malformed direct scope %o without retaining its page',
    invalid => {
      const path = buildServicesPath({ ...scope, ...invalid });
      const parsed = parseServicesQuery(new URL(path, 'https://hertzbeat.local').searchParams);
      expect(parsed).toMatchObject({ search: 'checkout', environmentFilter: 'prod', start: 1000, end: 61000 });
      expect(parsed.pageIndex).toBeUndefined();
      for (const key of Object.keys(invalid) as Array<keyof typeof invalid>) expect(parsed[key]).toBeUndefined();
      expect(canonicalServicesReturnPath(path)).toBeUndefined();
    }
  );
  it.each(['performance', 'registered'])('preserves valid %s context exactly', view => {
    const query = { ...scope, view, sort: 'latencyP95Ms', order: 'asc' };
    const path = buildServicesPath(query);
    expect(parseServicesQuery(new URL(path, 'https://hertzbeat.local').searchParams)).toEqual(query);
    expect(canonicalServicesReturnPath(path)).toBe(path);
  });
});

it('keeps exact observed service filters, but drops invalid or unrelated evidence state', () => {
  const evidence = {
    frontendActivity: { journey: 'paiement-validé', operation: 'place order', view: '/checkout' },
    insightSource: 'profiling'
  } as const;
  const query = { ...scope, observed: true, serviceName: 'shop', ...evidence };
  const path = buildServicesPath(query);
  const params = new URL(path, 'https://hertzbeat.local').searchParams;
  expect(parseServicesQuery(params)).toMatchObject(query);
  expect(canonicalServicesReturnPath(path)).toBe(path);
  params.set('frontendView', '//other.example/path');
  params.set('insightSource', 'invalid');
  expect(parseServicesQuery(params).frontendActivity).toBeUndefined();
  expect(parseServicesQuery(params).insightSource).toBeUndefined();
  expect(buildServicesPath({ ...scope, ...evidence })).toBe(buildServicesPath(scope));
});

it.each([
  'start=9000000000000000&end=9000000000000010',
  'start=1&end=2&start=2',
  'start=1&end=3&timeZone=UTC&timeZone=CET',
  'start=1&end=2&timeZone='
])('keeps invalid evidence invalid when re-opening %s', search => {
  const query = parseServicesQuery(new URLSearchParams(search));
  expect(servicesExactWindow(query)).toBeUndefined();
  expect(
    servicesExactWindow(parseServicesQuery(new URL(buildServicesPath(query), 'https://example.test').searchParams))
  ).toBeUndefined();
});
it('bounds the directory page to the server integer range', () => {
  expect(parseServicesQuery(new URLSearchParams('pageIndex=2147483648')).pageIndex).toBeUndefined();
});

it('keeps the directory usable when a deployment link has a blank service name', () => {
  const parsed = parseServicesQuery(
    new URLSearchParams('view=registered&search=shop&observed=true&serviceName=+&resourcePage=3&runtimeMetric=test')
  );
  expect(parsed).toEqual({ view: 'registered', search: 'shop' });
  expect(buildServicesPath({ ...parsed, observed: true, serviceName: '  ', resourcePage: 3 })).toBe(
    buildServicesPath(parsed)
  );
});

describe('service change links', () => {
  const window = { start: 1000, end: 61000, timeZone: 'Asia/Seoul' };
  const observation = { observed: true, serviceName: 'checkout / v2', environment: 'prod' };
  const changes = { ...window, section: 'changes', anchor: 1000 } as const;
  const read = (path: string) => parseServicesQuery(new URL(path, 'https://hertzbeat.local').searchParams);

  it.each([
    observation,
    { entityId: '9223372036854775807', serviceName: 'checkout', serviceNamespace: 'shop' },
    { monitorId: '42', resolve: true }
  ])('admits direct entry and canonical returns for %o', identity => {
    const query = { ...changes, ...identity };
    const path = buildServicesPath(query);
    expect(read(path)).toEqual(query);
    expect(canonicalServicesReturnPath(path)).toBe(path);
  });

  it('keeps the original alert anchor when visiting the overview and reopening changes', () => {
    const query = { ...changes, ...observation, anchor: 4000 };
    const overview = read(buildServicesPath({ ...query, section: undefined }));
    expect(overview.section).toBeUndefined();
    expect(read(buildServicesPath({ ...overview, section: 'changes' }))).toEqual(query);
  });

  it.each([{ monitorId: '7' }, { entityId: '24' }])(
    'round-trips only a valid metric on the %o changes tab',
    selector => {
      const base = { ...changes, ...selector, insightSource: 'infrastructure' } as const;
      const query = { ...base, runtimeMetric: 'jvm_memory_used_bytes' };
      const path = buildServicesPath(query);
      expect(read(path)).toEqual(query);
      expect(canonicalServicesReturnPath(path)).toBe(path);
      expect(read(path + '&runtimeMetric=other')).toEqual(base);
      expect(read(buildServicesPath({ ...query, runtimeMetric: 'sum(foo)' }))).toEqual(base);
      expect(read(buildServicesPath({ ...query, section: undefined })).runtimeMetric).toBeUndefined();
    }
  );

  it.each([
    JSON.stringify(['ci/main', 'build#7?x=a&b=+%']),
    JSON.stringify(['otlp', 45000, 'log/1+#', 0]),
    JSON.stringify(['otlp', 45000, null, 3]),
    JSON.stringify(['ci', 'e'.repeat(1015)]),
    JSON.stringify(['ci', '\u754c'.repeat(1015)])
  ])('encodes a selected deployment exactly once', deploymentEvent => {
    const query = { ...changes, ...observation, deploymentEvent };
    const path = buildServicesPath(query);
    expect(new URL(path, 'https://hertzbeat.local').searchParams.get('deploymentEvent')).toBe(deploymentEvent);
    expect(read(path)).toEqual(query);
    expect(canonicalServicesReturnPath(path)).toBe(path);
  });

  it('opens commit inspection only for one explicit event and an exact observed deployment', () => {
    const query = { ...changes, ...observation, deploymentEvent: '["ci","2"]', inspect: 'commit' } as const;
    const path = buildServicesPath(query);
    expect(path).toContain('inspect=commit');
    expect(read(path)).toEqual(query);
    expect(canonicalServicesReturnPath(path)).toBe(path);
    expect(read(path + '&inspect=commit').inspect).toBeUndefined();
    expect(read(path.replace('inspect=commit', 'inspect=other')).inspect).toBeUndefined();
    expect(read(buildServicesPath({ ...query, deploymentEvent: undefined })).inspect).toBeUndefined();
    expect(read(buildServicesPath({ ...query, resolve: true })).inspect).toBeUndefined();
    expect(read(buildServicesPath({ ...query, section: undefined })).inspect).toBeUndefined();
    expect(read(buildServicesPath({ ...query, end: undefined })).inspect).toBeUndefined();
  });

  it('returns to the chosen signal after closing an inspection without losing the deployment or alert', () => {
    const query = { ...changes, ...observation, deploymentEvent: '["ci","2"]', inspect: 'commit' } as const;
    for (const next of [
      { insightSource: 'infrastructure', runtimeMetric: 'app_duration_ms' },
      { insightSource: 'apm' },
      { insightSource: 'infrastructure' },
      { runtimeMetric: 'app_duration_ms' }
    ] as const) {
      const path = buildServicesPath({ ...query, ...next });
      expect(path).not.toContain('inspect=');
      expect(read(path)).toMatchObject({ deploymentEvent: query.deploymentEvent, anchor: query.anchor, ...next });
      expect(read(path + '&inspect=commit').inspect).toBeUndefined();
      expect(canonicalServicesReturnPath(path)).toBe(path);
      expect(canonicalServicesReturnPath(path + '&inspect=commit')).toBeUndefined();
    }
    const logs = { ...query, insightSource: 'logs' } as const;
    expect(read(buildServicesPath(logs))).toEqual(logs);
  });

  it('retains the existing return URL limit for fields outside the event selector', () => {
    const query = { ...changes, ...observation, search: 'a'.repeat(8192) };
    expect(canonicalServicesReturnPath(buildServicesPath(query))).toBeUndefined();
    const deploymentEvent = JSON.stringify(['ci', 'e'.repeat(1015)]);
    expect(canonicalServicesReturnPath(buildServicesPath({ ...query, deploymentEvent }))).toBeUndefined();
  });

  it.each([
    'serviceName=unscoped',
    'observed=true&serviceName=+',
    'observed=true&serviceName=' + 'a'.repeat(129),
    'entityId=7&serviceNamespace=bad%00value',
    'entityId=7&environment=+',
    'entityId=0',
    'monitorId=9223372036854775808',
    'monitorId=1&monitorId=2',
    'monitorId=7&entityId=1',
    'monitorId=7&serviceName=checkout&observed=true',
    'monitorId=7&environment=prod',
    'monitorId=7&resolve=unrecognized',
    'observed=true&serviceName=a&serviceName=b',
    'entityId=7&environment=prod&environment=dev',
    'monitorId=7&section=changes',
    'monitorId=7&resolve=true&resolve=false'
  ])('rejects invalid or ambiguous change scope %s', identity => {
    const params = new URLSearchParams('section=changes&start=1000&end=61000&timeZone=UTC&' + identity);
    expect(parseServicesQuery(params).section).toBeUndefined();
    expect(canonicalServicesReturnPath('/observability/services?' + params.toString())).toBeUndefined();
  });

  it.each(['999', '61000', '1e4', '1000&anchor=2000'])('drops invalid anchors %s', anchor => {
    const path = buildServicesPath({ ...window, ...observation, section: 'changes' }) + '&anchor=' + anchor;
    expect(read(path).anchor).toBeUndefined();
    expect(canonicalServicesReturnPath(path)).toBeUndefined();
  });

  it('drops orphaned, duplicate and oversized event selectors', () => {
    const event = JSON.stringify(['ci', '123']);
    const base = buildServicesPath({ ...changes, ...observation, deploymentEvent: event });
    expect(read(base + '&deploymentEvent=other').deploymentEvent).toBeUndefined();
    expect(
      read(buildServicesPath({ ...observation, ...window, deploymentEvent: event })).deploymentEvent
    ).toBeUndefined();
    const oversized = JSON.stringify(['ci', 'e'.repeat(1016)]);
    expect(
      read(buildServicesPath({ ...changes, ...observation, deploymentEvent: oversized })).deploymentEvent
    ).toBeUndefined();
    expect(buildServicesPath({ ...changes, resolve: true, deploymentEvent: event })).toBe(buildServicesPath(window));
  });

  it.each(['//other.example', '["ci"]', '["otlp",1000,"id",-1]', '{"href":"/alerts"}'])(
    'rejects malformed event selection %s',
    value => {
      const path = buildServicesPath({ ...changes, ...observation }) + '&deploymentEvent=' + encodeURIComponent(value);
      expect(read(path).deploymentEvent).toBeUndefined();
      expect(canonicalServicesReturnPath(path)).toBeUndefined();
    }
  );
});
