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
  exploreServiceState,
  serviceEvidenceTarget,
  serviceReturnState
} from '@/shared/navigation/service-return-state';
import { serviceEntryState, servicePathQuery, serviceSectionTarget } from '@/shared/navigation/service-visit';
import { changesParams } from '../api/service-changes';
import { catalogStateSchema } from '@/shared/navigation/use-catalog-location';
import { appRouteCatalog } from '@/app/route-registry';
import { buildServicesPath, parseServicesQuery, canonicalServicesReturnPath } from '@/shared/navigation/services-path';
import {
  observedServiceOrigin,
  buildServiceLogPatternQuery,
  buildServiceRuntimeQuery,
  buildServiceSignalPath,
  buildResourceSamplePath,
  buildObservedDeploymentPath,
  buildDeploymentDirectoryPath
} from './services-navigation';
import { parseExploreQuery, buildExplorePath } from '../../explore/model/explore-url-model';
import { exploreHandoffState } from '../../explore/model/explore-query';
import { buildLogInvestigationPath } from '../../explore/model/explore-investigation-model';
import { createTraceNavigation } from '../../explore/model/explore-trace-navigation';
import { buildRuntimeSeriesQuery } from '../../explore/model/service-runtime-metric-query';
import { buildSignalApiPath } from '../../explore/api/explore-api';
import { traceEvidenceFixture } from '@/test/trace-evidence-fixtures';

const source = {
  view: 'performance',
  sort: 'latencyP95Ms',
  order: 'asc',
  entityId: '7',
  serviceName: 'checkout',
  serviceNamespace: 'commerce',
  environment: 'prod',
  search: 'check',
  environmentFilter: 'prod',
  operation: '/checkout',
  errorsOnly: true,
  pageIndex: 2,
  start: 1750000000000,
  end: 1750000060000,
  timeZone: 'UTC',
  instance: 'instance-1'
};
describe('service endpoint navigation', () => {
  it('uses the reported service identity and preserves the investigation for log patterns', () => {
    const investigation = { ...source, entityId: undefined, observed: true };
    const query = buildServiceLogPatternQuery(investigation, {
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      deploymentEnvironment: 'prod'
    });
    expect(query).toMatchObject({
      signal: 'logs',
      logAggregation: 'patterns',
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'prod',
      start: source.start,
      end: source.end,
      timeZone: 'UTC'
    });
    const reopened = parseExploreQuery(new URL(buildExplorePath(query), 'https://hertzbeat.local').searchParams);
    expect(reopened.servicesReturnTo).toBe(buildServicesPath(investigation));
    expect(reopened.entityId).toBeUndefined();
  });

  it('keeps an unreported namespace distinct from the same service in every other namespace', () => {
    const query = buildServiceLogPatternQuery(
      { ...source, entityId: undefined, observed: true },
      {
        serviceName: 'checkout',
        serviceNamespace: null,
        deploymentEnvironment: 'prod'
      }
    );
    expect(query.serviceNamespace).toBeUndefined();
    expect(query.searchSyntax).toBe('structured-v1');
    expect(query.query).toBe('(-resource.service.namespace:* OR resource.service.namespace:"")');
  });

  it('scopes missing dimensions to the selected observation in log search and pattern sampling', () => {
    const investigation = {
      ...source,
      entityId: undefined,
      observed: true,
      environment: undefined,
      serviceNamespace: undefined
    };
    const query = buildServiceLogPatternQuery(investigation, {
      serviceName: source.serviceName,
      serviceNamespace: null,
      deploymentEnvironment: null
    });
    const missing =
      '(-resource.service.namespace:* OR resource.service.namespace:"") AND ' +
      '(-resource.deployment.environment.name:* OR resource.deployment.environment.name:"")';
    const direct = parseExploreQuery(
      new URL(buildServiceSignalPath(investigation, 'logs'), 'https://hertzbeat.local').searchParams
    );
    for (const item of [query, direct]) {
      const api = new URL(buildSignalApiPath(item), 'https://hertzbeat.local');
      expect(Object.fromEntries(api.searchParams)).toMatchObject({
        serviceName: source.serviceName,
        searchSyntax: 'structured-v1',
        search: missing,
        start: String(source.start),
        end: String(source.end)
      });
    }
    const generic = buildServiceSignalPath({ ...investigation, observed: false }, 'logs');
    expect(new URL(generic, 'https://hertzbeat.local').searchParams.has('query')).toBe(false);
  });

  it('uses an exact runtime scope and reopens the selected metric after exploring it', () => {
    const investigation = {
      ...source,
      entityId: undefined,
      observed: true,
      serviceNamespace: undefined,
      timeZone: undefined
    };
    const scope = buildServiceRuntimeQuery(
      investigation,
      {
        serviceName: 'checkout',
        serviceNamespace: null,
        deploymentEnvironment: 'prod'
      },
      { from: source.start, to: source.end }
    );
    const metric = { metricName: 'jvm_memory_used_bytes', family: 'memory' };
    const query = buildRuntimeSeriesQuery(scope, investigation, metric);
    const reopened = parseExploreQuery(new URL(buildExplorePath(query), 'https://hertzbeat.local').searchParams);
    const path = new URL(buildSignalApiPath(reopened), 'https://hertzbeat.local');
    expect(Object.fromEntries(path.searchParams)).toMatchObject({
      serviceName: 'checkout',
      environment: 'prod',
      instance: 'instance-1',
      filter: 'service_namespace=""',
      query: metric.metricName,
      start: String(source.start),
      end: String(source.end)
    });
    expect(path.searchParams.has('serviceNamespace')).toBe(false);
    expect(canonicalServicesReturnPath(reopened.servicesReturnTo)).toBe(
      buildServicesPath({ ...investigation, runtimeMetric: metric.metricName, timeZone: 'UTC' })
    );
  });

  it('keeps a runtime metric only on an observed service and rejects duplicate or malformed selectors', () => {
    const selection = { observed: true, serviceName: 'checkout', start: source.start, end: source.end };
    const read = (suffix: string) => parseServicesQuery(new URLSearchParams(suffix)).runtimeMetric;
    const path = buildServicesPath({ ...selection, runtimeMetric: 'jvm_threads_live' });
    expect(path).toContain('runtimeMetric=jvm_threads_live');
    expect(read(path.split('?')[1]!)).toBe('jvm_threads_live');
    expect(read('serviceName=checkout&runtimeMetric=jvm_threads_live')).toBeUndefined();
    expect(read('observed=true&serviceName=checkout&runtimeMetric=x&runtimeMetric=y')).toBeUndefined();
    expect(buildServicesPath({ ...selection, runtimeMetric: 'sum(foo)' })).toEqual(buildServicesPath(selection));
  });
  const sample = { traceId: '1'.repeat(32), spanId: 'a'.repeat(16), sampleTime: source.start + 1 };
  const observed = {
    observed: true,
    serviceName: source.serviceName,
    serviceNamespace: source.serviceNamespace,
    environment: source.environment,
    start: source.start,
    end: source.end,
    timeZone: source.timeZone
  };

  it('keeps frontend activity filters and origin even when the sample omits a service name', () => {
    const entry = { ...observed, frontendActivity: { journey: 'cart', view: '/checkout' } };
    const serviceMapSearch = '?sourceKind=otlp-trace-call&nodeId=checkout';
    const evidence = serviceEvidenceTarget(buildResourceSamplePath(entry, sample)!, entry, {
      owner: 'team',
      state: { serviceMapSearch }
    })!;
    const path = buildServicesPath(entry);
    expect(exploreServiceState(evidence.to, path, evidence.state, 'team')).toMatchObject({ serviceMapSearch });
  });

  it.each(['serviceNamespace', 'environment'] as const)(
    'opens the deployment directory for a ranking across %s',
    key => {
      const aggregate = { ...source, [key]: undefined };
      expect(buildObservedDeploymentPath(aggregate)).toBeUndefined();
      const destination = new URL(buildDeploymentDirectoryPath(aggregate)!, 'https://hertzbeat.local');
      expect(destination.pathname).toBe('/entities');
      expect(Object.fromEntries(destination.searchParams)).toMatchObject({
        type: 'service',
        search: 'checkout',
        start: String(source.start),
        end: String(source.end),
        timeZone: 'UTC'
      });
      expect(destination.searchParams.get('environment')).toBe(aggregate.environment ?? null);
      expect(destination.searchParams.has('entityId')).toBe(false);
      expect(destination.searchParams.get('pageIndex')).toBe('0');
      expect(buildDeploymentDirectoryPath(source)).toBeUndefined();
    }
  );

  it('links only the selected exact deployment without leaking catalog filters', () => {
    expect(buildObservedDeploymentPath(source)).toBe(buildServicesPath(observed));
    expect(buildObservedDeploymentPath({ ...source, serviceName: undefined })).toBeUndefined();
    expect(buildObservedDeploymentPath({ ...source, end: source.start - 1 })).toBeUndefined();
  });

  it('restores map position only on the exact service return and excludes unrelated history state', () => {
    const path = buildServicesPath(observed);
    const endpointFlow = { expanded: true, identity: 'user-scope' };
    const state = {
      serviceMapReturn: { path, endpointFlow, catalog: { extra: 'ignore', serviceListSearch: '?page=1' } }
    };
    expect(serviceReturnState(path, state)).toEqual({ endpointFlow, serviceListSearch: '?page=1' });
    expect(serviceReturnState(buildServicesPath({ ...observed, serviceName: 'other' }), state)).toBeUndefined();
    const unsafe = 'https://external.invalid/' + path;
    expect(serviceReturnState(unsafe, { serviceMapReturn: { path: unsafe, endpointFlow } })).toBeUndefined();
  });

  it('round-trips the endpoint, request filter and page through the focused span', () => {
    const endpoint = {
      ...observed,
      resourcePage: 3,
      endpointSelection: {
        traceId: 'c'.repeat(32),
        spanId: 'f'.repeat(16),
        errorsOnly: true,
        page: 2,
        direction: 'upstream' as const
      }
    };
    const url = new URL(buildResourceSamplePath(endpoint, sample)!, 'https://hertzbeat.local');
    const query = parseExploreQuery(url.searchParams);
    expect(query).toMatchObject({ traceId: sample.traceId, spanId: sample.spanId, signal: 'traces' });
    expect(query.servicesReturnTo).toBe(buildServicesPath(endpoint));
    expect(new URL(buildExplorePath(query), url).searchParams.get('servicesReturnTo')).toBe(
      buildServicesPath(endpoint)
    );
    expect(buildResourceSamplePath(endpoint, { ...sample, sampleTime: source.end + 1 })).toBeUndefined();
  });
});

describe('services investigation navigation', () => {
  it('registers the application observability services page', () => {
    expect(appRouteCatalog).toHaveProperty('services', expect.objectContaining({ path: '/observability/services' }));
  });
  it.each(['logs', 'traces'] as const)('keeps a queryable %s handoff and canonical service context', signal => {
    const path = buildServiceSignalPath(source, signal);
    const query = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    expect(exploreHandoffState(query)).toBe('scoped');
    const api = new URL(buildSignalApiPath(query), 'https://hertzbeat.local');
    if (signal === 'traces')
      expect(Object.fromEntries(api.searchParams)).toMatchObject({
        operationName: '/checkout',
        errorOnly: 'true',
        spanScope: 'root'
      });
    else expect(api.searchParams.has('operationName')).toBe(false);
    expect(query).toMatchObject({
      entityId: '7',
      serviceName: 'checkout',
      environment: 'prod',
      instance: 'instance-1',
      start: source.start,
      end: source.end
    });
    expect(canonicalServicesReturnPath(query.servicesReturnTo)).toBe(buildServicesPath(source));
    expect(parseServicesQuery(new URL(query.servicesReturnTo!, 'https://hertzbeat.local').searchParams)).toEqual(
      source
    );
    expect(new URL(buildExplorePath(query), 'https://hertzbeat.local').searchParams.get('servicesReturnTo')).toBe(
      buildServicesPath(source)
    );
  });
  it('keeps details → trace results → service overview as separate return levels', () => {
    const path = buildServiceSignalPath(source, 'traces');
    const query = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    const row = traceEvidenceFixture({ observedStartTime: source.start, observedEndTime: source.end });
    if (query.signal !== 'traces') throw new Error('Expected traces');
    const result = createTraceNavigation([row], query, { from: source.start, to: source.end }, 'UTC', 'Unavailable');
    const detail = parseExploreQuery(new URL(result.links[row.traceId]!, 'https://hertzbeat.local').searchParams);
    expect(detail.returnTo).toMatch(/^\/explore\?/);
    const back = parseExploreQuery(new URL(detail.returnTo!, 'https://hertzbeat.local').searchParams);
    expect(exploreHandoffState(back)).toBe('scoped');
    expect(back.servicesReturnTo).toBe(buildServicesPath(source));
    expect(back).toMatchObject({ query: '/checkout', errorOnly: true, start: source.start, end: source.end });
  });
  it('returns selected logs to their queryable log list before the service overview', () => {
    const query = parseExploreQuery(
      new URL(buildServiceSignalPath(source, 'logs'), 'https://hertzbeat.local').searchParams
    );
    const path = buildLogInvestigationPath(
      query,
      { logRecordUid: 'local-log-1', timeUnixNano: String(BigInt(source.start) * 1000000n) },
      { from: source.start, to: source.end },
      'UTC'
    );
    const focused = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    expect(exploreHandoffState(focused)).toBe('scoped');
    const back = parseExploreQuery(new URL(focused.returnTo!, 'https://hertzbeat.local').searchParams);
    expect(back.signal).toBe('logs');
    expect(exploreHandoffState(back)).toBe('scoped');
    expect(back.servicesReturnTo).toBe(buildServicesPath(source));
  });
  it('keeps a full 1024-character Unicode deployment key through a focused Explore result and back', () => {
    const deploymentEvent = JSON.stringify(['ci', '\u6d4b'.repeat(1024 - JSON.stringify(['ci', '']).length)]);
    const selected = { ...source, section: 'changes', deploymentEvent } as const;
    const list = parseExploreQuery(
      new URL(buildServiceSignalPath(selected, 'logs'), 'https://hertzbeat.local').searchParams
    );
    const detail = buildLogInvestigationPath(
      list,
      {
        logRecordUid: 'local-log-1',
        timeUnixNano: String(BigInt(source.start) * 1000000n)
      },
      { from: source.start, to: source.end },
      source.timeZone
    );
    const focused = parseExploreQuery(new URL(detail, 'https://hertzbeat.local').searchParams);
    expect(focused.servicesReturnTo).toBe(buildServicesPath(selected));
    expect(focused.returnTo).toBe(buildExplorePath(list));
  });
  it('does not widen the Explore list limit for a long search alongside a short deployment key', () => {
    const selected = { ...source, section: 'changes', deploymentEvent: '["ci","7"]' } as const;
    const list = parseExploreQuery(
      new URL(buildServiceSignalPath(selected, 'logs'), 'https://hertzbeat.local').searchParams
    );
    const detail = buildLogInvestigationPath(
      { ...list, query: 'a'.repeat(8192) },
      { logRecordUid: 'log-1', timeUnixNano: String(BigInt(source.start) * 1000000n) },
      { from: source.start, to: source.end },
      source.timeZone
    );
    expect(new URL(detail, 'https://hertzbeat.local').searchParams.has('returnTo')).toBe(false);
  });
  it('allows unresolved scoped telemetry without requiring a catalog entity', () => {
    const query = parseExploreQuery(
      new URL(buildServiceSignalPath({ ...source, entityId: undefined }, 'traces'), 'https://hertzbeat.local')
        .searchParams
    );
    expect(exploreHandoffState(query)).not.toBe('invalid');
    expect(query.entityId).toBeUndefined();
    expect(query.serviceName).toBe('checkout');
  });
  it.each([
    'https://external.test',
    '//external.test',
    '/entities?entityId=7',
    '/observability/services?returnTo=/explore',
    '/observability/services?token=secret',
    '/observability/services?entityId=host'
  ])('rejects unsafe/noncanonical return %s', path => {
    expect(canonicalServicesReturnPath(path)).toBeUndefined();
  });
});

it('returns from observed endpoint tabs to the filtered catalog, originating ranking, or canonical map', () => {
  const catalogReturn = '/entities?search=checkout&pageIndex=2&environment=prod&token=leak';
  const catalog = observedServiceOrigin(source, { catalogReturn });
  expect(catalog?.path).toContain('search=checkout');
  expect(catalog?.path).toContain('pageIndex=2');
  expect(catalog?.path).not.toContain('leak');
  const selected = buildServicesPath(source);
  const serviceListSearch = new URL(selected, 'https://example.test').search;
  expect(observedServiceOrigin(source, { serviceListSearch })?.path).toEqual(selected);
  expect(observedServiceOrigin({ ...source, start: source.start - 1000 }, { serviceListSearch })).toBeUndefined();
  expect(observedServiceOrigin(source, { serviceListSearch: serviceListSearch + '&token=leak' })).toBeUndefined();
  const serviceMapSearch =
    '?depth=1&sourceKind=otlp-trace-call&nodeId=checkout&start=' +
    source.start +
    '&end=' +
    source.end +
    '&timeZone=UTC';
  expect(observedServiceOrigin(source, { serviceMapSearch })?.path).toContain('sourceKind=otlp-trace-call');
});

describe('change investigation returns', () => {
  const window = { start: source.start, end: source.end, timeZone: 'Asia/Seoul' };
  const query = {
    ...window,
    section: 'changes',
    observed: true,
    serviceName: 'checkout',
    anchor: source.start + 1
  } as const;
  const alert = { ...window, kind: 'alert', alertId: 11, returnTo: '/alerts?status=firing&pageIndex=3&token=drop' };

  const monitor = {
    ...window,
    start: window.end - 3600000,
    kind: 'monitor',
    monitorId: 7,
    history: '1h',
    refresh: 0,
    metric: 'http.status',
    returnTo: '/monitors?app=website'
  };
  const map =
    '?sourceKind=otlp-trace-call&nodeId=checkout&depth=1&' +
    new URLSearchParams({ start: String(window.start), end: String(window.end), timeZone: window.timeZone }).toString();
  it.each([
    { selector: { monitorId: '7', resolve: true }, catalog: { serviceInvestigation: monitor }, route: '/monitors/7' },
    {
      selector: { entityId: '42', resolve: true },
      catalog: { serviceInvestigation: alert },
      route: '/alerts/11/investigate'
    },
    { selector: { observed: true, serviceName: 'checkout' }, catalog: { serviceMapSearch: map }, route: '/topology' }
  ])(
    'restores $route through overview, changes, Explore, log detail and the results list',
    ({ selector, catalog, route }) => {
      const owner = 'team';
      const entry = {
        ...window,
        ...selector,
        anchor: query.anchor,
        deploymentEvent: '["ci","7"]',
        section: 'changes'
      } as const;
      const entryPath = buildServicesPath(entry);
      const state = serviceEntryState(entryPath, catalogStateSchema.parse(catalog), owner);
      const overview = {
        ...('entityId' in selector ? entry : query),
        section: undefined,
        resolve: undefined,
        deploymentEvent: undefined
      };
      const first = serviceSectionTarget(entry, overview, { owner, state });
      const current = servicePathQuery(first.path)!;
      const changes = serviceSectionTarget(current, { ...current, section: 'changes' }, { owner, state: first.state });
      expect(changes.path).toBe(entryPath);
      const exact = { ...query, deploymentEvent: entry.deploymentEvent };
      const evidence = serviceEvidenceTarget(buildServiceSignalPath(exact, 'logs'), entry, {
        state: changes.state,
        owner
      })!;
      const list = parseExploreQuery(new URL(evidence.to, 'https://hertzbeat.local').searchParams);
      expect(list.servicesReturnTo).toBe(entryPath);
      const detail = buildLogInvestigationPath(
        list,
        { logRecordUid: 'log-1', timeUnixNano: String(BigInt(window.start) * 1000000n) },
        { from: window.start, to: window.end },
        window.timeZone
      );
      const detailState = exploreServiceState(evidence.to, detail, evidence.state, owner);
      const back = parseExploreQuery(new URL(detail, 'https://hertzbeat.local').searchParams).returnTo!;
      const listState = exploreServiceState(detail, back, detailState, owner);
      const returned = exploreServiceState(back, entryPath, listState, owner);
      const restored = servicePathQuery(entryPath)!;
      const origin = observedServiceOrigin(restored, catalogStateSchema.parse(returned))!;
      const url = new URL(origin.path, 'https://hertzbeat.local');
      expect(url.pathname).toBe(route);
      if (route === '/topology') expect(url.searchParams.get('nodeId')).toBe('checkout');
      if ('monitorId' in selector) {
        expect(origin.state?.serviceInvestigation).toEqual(monitor);
        expect(Object.fromEntries(new URLSearchParams(changesParams(restored)))).toEqual({
          monitorId: '7',
          resolve: 'true',
          start: String(window.start),
          end: String(window.end)
        });
      }
    }
  );

  it('restores a non-centred alert window and public list filters through Explore', () => {
    const selected = { ...query, deploymentEvent: JSON.stringify(['ci', 'deploy/7']) };
    const path = buildServiceSignalPath(selected, 'logs');
    const explore = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    expect(explore.servicesReturnTo).toBe(buildServicesPath(selected));
    const back = explore.servicesReturnTo!;
    const catalog = { serviceInvestigation: alert, private: 'drop' };
    const state = serviceReturnState(back, { serviceMapReturn: { path: back, catalog, endpointFlow: {} } });
    const returned = parseServicesQuery(new URL(back, 'https://hertzbeat.local').searchParams);
    expect(returned).toEqual(selected);
    const origin = observedServiceOrigin(returned, state);
    expect(origin?.label).toBe('alertInvestigation.title');
    const route = new URL(origin!.path, 'https://hertzbeat.local');
    expect(route.pathname).toBe('/alerts/11/investigate');
    expect(Object.fromEntries(route.searchParams)).toEqual({
      start: String(window.start),
      end: String(window.end),
      timeZone: window.timeZone,
      returnTo: '/alerts?status=firing&pageIndex=3'
    });
  });

  it('keeps a monitor return scoped to the original frozen investigation after a candidate and range change', () => {
    const monitor = {
      ...window,
      start: window.end - 3600000,
      kind: 'monitor',
      monitorId: 7,
      history: '1h',
      refresh: 0,
      metric: 'http.status',
      returnTo: '/monitors?app=website&pageIndex=2&password=drop'
    };
    const state = catalogStateSchema.parse({ serviceInvestigation: monitor });
    const origin = observedServiceOrigin(query, state);
    expect(origin?.label).toBe('monitor.detail');
    const route = new URL(origin!.path, 'https://hertzbeat.local');
    expect(route.pathname).toBe('/monitors/7');
    expect(Object.fromEntries(route.searchParams)).toEqual({
      metric: 'http.status',
      history: '1h',
      refresh: '0',
      returnTo: '/monitors?app=website&pageIndex=2'
    });
    expect(origin?.state).toMatchObject({
      serviceInvestigation: { monitorId: 7, start: monitor.start, end: monitor.end, timeZone: monitor.timeZone }
    });
    expect(JSON.stringify(origin)).not.toContain('drop');
    expect(observedServiceOrigin({ ...query, monitorId: '8' }, state)).toBeUndefined();
  });

  it.each([{ alertId: 0 }, { end: window.start }, { timeZone: 'bad/zone' }, { kind: 'other' }])(
    'ignores invalid investigation state %o',
    patch => {
      const state = catalogStateSchema.parse({ serviceInvestigation: { ...alert, ...patch }, path: '//example.test' });
      expect(observedServiceOrigin(query, state)).toBeUndefined();
    }
  );
});
