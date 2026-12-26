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

import { z } from 'zod';
import { applicationRoutePaths } from './app-paths';
import { readFrontendActivity, writeFrontendActivity, type ServiceFrontendActivity } from './service-frontend-activity';
import {
  parseQueryContext,
  writeQueryContext,
  normalizeInvestigationTimeZone,
  type QueryContext
} from '@/shared/query-context';

const insightSignals = ['apm', 'logs', 'profiling', 'infrastructure'] as const;
export type ServiceInsightSignal = (typeof insightSignals)[number];

export type ServiceEndpointSelection = {
  traceId: string;
  spanId: string;
  errorsOnly: boolean;
  page: number;
  direction?: 'upstream' | 'downstream' | undefined;
};

export type ServiceSelection = 'logical' | 'deployment';

export type ServicesQuery = QueryContext & {
  observed?: boolean | undefined;
  section?: 'changes' | undefined;
  anchor?: number | undefined;
  resolve?: boolean | undefined;
  deploymentEvent?: string | undefined;
  inspect?: 'commit' | undefined;
  runtimeMetric?: string | undefined;
  frontendActivity?: ServiceFrontendActivity | undefined;
  insightSource?: ServiceInsightSignal | undefined;
  resourcePage?: number | undefined;
  resourceView?: 'database' | undefined;
  endpointSelection?: ServiceEndpointSelection | undefined;
  view?: string | undefined;
  sort?: string | undefined;
  order?: string | undefined;
  search?: string | undefined;
  environmentFilter?: string | undefined;
  operation?: string | undefined;
  errorsOnly?: boolean | undefined;
  pageIndex?: number | undefined;
  start?: number | undefined;
  end?: number | undefined;
  timeZone?: string | undefined;
};
const textFields = ['search', 'environmentFilter', 'operation', 'view', 'sort', 'order'] as const;

export const serviceSortKeys = ['errorCount', 'errorRate', 'requestCount', 'latencyP95Ms', 'name'] as const;
const directoryEnums = { view: ['performance', 'registered'], sort: serviceSortKeys, order: ['asc', 'desc'] } as const;

const runtimeMetricName = /^[A-Za-z_:][A-Za-z0-9_:]*$/u;

function readRuntimeMetric(params: URLSearchParams) {
  const [name, ...rest] = params.getAll('runtimeMetric');
  return !rest.length && name && runtimeMetricName.test(name) ? name : undefined;
}

function readServiceEvidence(params: URLSearchParams, query: ServicesQuery) {
  const runtimeMetric = readRuntimeMetric(params);
  const [source, ...rest] = params.getAll('insightSource');
  const insightSource = !rest.length && insightSignals.find(signal => signal === source);
  if (runtimeMetric) query.runtimeMetric = runtimeMetric;
  if (insightSource) query.insightSource = insightSource;
  const [inspect, ...extra] = params.getAll('inspect');
  if (!extra.length && inspect === 'commit' && canInspect(query)) query.inspect = inspect;
}

function parseObservedResources(
  params: URLSearchParams,
  serviceName: string | undefined
): Pick<ServicesQuery, 'observed' | 'resourcePage' | 'resourceView' | 'endpointSelection' | 'frontendActivity'> {
  if (params.get('observed') !== 'true' || !serviceName) return {};
  const resourcePage = params.get('resourcePage');
  const database = params.get('resourceView') === 'database';
  const frontendActivity = readFrontendActivity(params);
  const endpointSelection = database ? undefined : parseEndpointSelection(params);
  return {
    observed: true,
    ...(frontendActivity ? { frontendActivity } : {}),
    ...(database ? { resourceView: 'database' } : {}),
    ...(endpointSelection ? { endpointSelection } : {}),
    ...(resourcePage && /^[1-9]\d*$/u.test(resourcePage) && Number(resourcePage) <= 2_147_483_647
      ? { resourcePage: Number(resourcePage) }
      : {})
  };
}

function parseEndpointSelection(params: URLSearchParams): ServiceEndpointSelection | undefined {
  const traceId = params.get('endpointTraceId');
  const spanId = params.get('endpointSpanId');
  if (!traceId || !spanId || !/^[0-9a-f]{32}$/u.test(traceId) || !/^[0-9a-f]{16}$/u.test(spanId)) return;
  const page = params.get('endpointPage') ?? '';
  const direction = params.get('endpointDirection');
  return {
    traceId,
    spanId,
    ...(direction === 'upstream' || direction === 'downstream' ? { direction } : {}),
    errorsOnly: params.get('endpointErrors') === 'true',
    page: /^\d{1,10}$/u.test(page) && Number(page) <= 2_147_483_647 ? Number(page) : 0
  };
}

function serviceRouteWindow(params: URLSearchParams): Pick<ServicesQuery, 'pageIndex' | 'start' | 'end' | 'timeZone'> {
  const result: ServicesQuery = {};
  const page = params.get('pageIndex');
  if (page && /^[1-9]\d*$/u.test(page) && Number(page) <= 2_147_483_647) result.pageIndex = Number(page);
  for (const key of ['start', 'end'] as const) {
    if (!params.has(key)) continue;
    result[key] = serviceTimeBound(params.getAll(key));
  }
  if (params.has('timeZone')) {
    const [zone, ...rest] = params.getAll('timeZone');
    result.timeZone = rest.length ? '' : (normalizeInvestigationTimeZone(zone) ?? '');
  }
  return result;
}

export function parseServicesQuery(params: URLSearchParams): ServicesQuery {
  const context = parseQueryContext(params);
  const query: ServicesQuery = {
    ...context,
    ...parseObservedResources(params, context.serviceName),
    ...Object.fromEntries(textFields.flatMap(key => (params.get(key)?.trim() ? [[key, params.get(key)!.trim()]] : []))),
    ...(params.get('errorsOnly') === 'true' ? { errorsOnly: true } : {}),
    ...serviceRouteWindow(params)
  };
  for (const key of ['view', 'sort', 'order'] as const) {
    const value = query[key];
    if (value !== undefined && !(directoryEnums[key] as readonly string[]).includes(value)) {
      delete query[key];
      delete query.pageIndex;
    }
  }
  if (hasChangeScope(params)) readChangeSelection(params, query);
  if (query.observed || query.section) readServiceEvidence(params, query);
  return query;
}

function readChangeSelection(params: URLSearchParams, query: ServicesQuery) {
  const anchor = serviceTimeBound(params.getAll('anchor'));
  if (inServiceWindow(query, anchor)) query.anchor = anchor;
  if (params.get('section') !== 'changes') return;
  query.section = 'changes';
  if (params.get('resolve') === 'true') query.resolve = true;
  const [event, ...others] = params.getAll('deploymentEvent');
  if (!others.length && validDeploymentEvent(event)) query.deploymentEvent = event;
}

function canInspect(query: ServicesQuery) {
  // Returning from a different signal must not reopen the previous error drawer.
  return (
    !query.runtimeMetric &&
    (!query.insightSource || query.insightSource === 'logs') &&
    query.observed &&
    !query.resolve &&
    !query.entityId &&
    !query.monitorId &&
    !!query.serviceName &&
    validDeploymentEvent(query.deploymentEvent) &&
    !!servicesExactWindow(query)
  );
}

const dimensions = ['serviceName', 'serviceNamespace', 'environment'] as const;
const serviceFields = ['entityId', ...dimensions];
const changeScopeFields = ['section', 'observed', 'monitorId', 'resolve', ...serviceFields];

function validChangeHint(value: string | null | undefined) {
  return value == null || (value.length <= 128 && !!value.trim() && !/\p{Cc}/u.test(value));
}

export function validServiceChangeHints(scope: QueryContext) {
  return dimensions.every(key => validChangeHint(scope[key]));
}

function validChangeId(id: string | null) {
  return id === null || (/^[1-9]\d{0,18}$/u.test(id) && BigInt(id) <= 9223372036854775807n);
}

function hasChangeScope(params: URLSearchParams) {
  if (changeScopeFields.some(field => params.getAll(field).length > 1)) return false;
  const resolve = params.get('resolve');
  if (resolve !== null && resolve !== 'true' && resolve !== 'false') return false;
  if (!validChangeId(params.get('monitorId')) || !validChangeId(params.get('entityId'))) return false;
  if (params.has('monitorId')) return !serviceFields.some(field => params.has(field));
  if (!dimensions.every(key => validChangeHint(params.get(key)))) return false;
  return params.has('entityId') || (params.get('observed') === 'true' && params.has('serviceName'));
}

function inServiceWindow(query: ServicesQuery, anchor: number) {
  if (!Number.isSafeInteger(anchor)) return false;
  const window = servicesExactWindow(query);
  return window && anchor >= window.from && anchor < window.to;
}

const maxDeploymentEventLength = 1024;
const deploymentEventKey = z.union([
  z.tuple([z.string().trim().min(1), z.string().trim().min(1)]),
  z.tuple([z.literal('otlp'), z.number().int().positive(), z.string().nullable(), z.number().int().nonnegative()])
]);

function validDeploymentEvent(value: string | undefined): value is string {
  if (!value || value.length > maxDeploymentEventLength) return false;
  try {
    return deploymentEventKey.safeParse(JSON.parse(value)).success;
  } catch {
    return false;
  }
}

function writeChangeSelection(params: URLSearchParams, query: ServicesQuery) {
  if ((!query.section && query.anchor == null) || !hasChangeScope(params)) return;
  if (query.section === 'changes') {
    params.set('section', 'changes');
    if (!params.has('observed')) writeServiceEvidence(params, query);
    if (query.resolve) params.set('resolve', 'true');
    if (validDeploymentEvent(query.deploymentEvent)) params.set('deploymentEvent', query.deploymentEvent);
    if (query.inspect === 'commit' && canInspect(query)) params.set('inspect', query.inspect);
  }
  if (query.anchor != null && inServiceWindow(query, query.anchor)) params.set('anchor', String(query.anchor));
}

export function buildServicesPath(query: ServicesQuery = {}) {
  const params = writeQueryContext(new URLSearchParams(), query);
  writeObservedResources(params, query);
  writeChangeSelection(params, query);
  textFields.forEach(key => {
    if (query[key]?.trim()) params.set(key, query[key].trim());
  });
  if (query.errorsOnly) params.set('errorsOnly', 'true');
  if (query.pageIndex) params.set('pageIndex', String(query.pageIndex));
  for (const key of ['start', 'end'] as const) if (query[key] != null) params.set(key, String(query[key]));
  if (query.timeZone != null) params.set('timeZone', query.timeZone);
  const search = params.toString();
  return applicationRoutePaths.services + (search ? '?' + search : '');
}

function writeServiceEvidence(params: URLSearchParams, query: ServicesQuery) {
  if (query.runtimeMetric && runtimeMetricName.test(query.runtimeMetric))
    params.set('runtimeMetric', query.runtimeMetric);
  if (query.insightSource) params.set('insightSource', query.insightSource);
}

function writeObservedResources(params: URLSearchParams, query: ServicesQuery) {
  if (query.observed && params.has('serviceName')) {
    params.set('observed', 'true');
    writeServiceEvidence(params, query);
    if (query.frontendActivity) writeFrontendActivity(params, query.frontendActivity);
    if (query.resourcePage) params.set('resourcePage', String(query.resourcePage));
    if (query.resourceView) params.set('resourceView', query.resourceView);
    if (!query.resourceView && query.endpointSelection) writeEndpointSelection(params, query.endpointSelection);
  }
}

function writeEndpointSelection(params: URLSearchParams, selection: ServiceEndpointSelection) {
  const { traceId, spanId, errorsOnly, page, direction } = selection;
  params.set('endpointTraceId', traceId);
  params.set('endpointSpanId', spanId);
  if (errorsOnly) params.set('endpointErrors', 'true');
  if (page > 0) params.set('endpointPage', String(page));
  if (direction) params.set('endpointDirection', direction);
}

export function servicesExactWindow(query: ServicesQuery) {
  const { start, end } = query;
  if (query.timeZone != null && !normalizeInvestigationTimeZone(query.timeZone)) return undefined;
  return Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start! > 0 &&
    end! > start! &&
    end! <= 8_640_000_000_000_000 &&
    end! - start! <= 86_400_000
    ? { from: start!, to: end! }
    : undefined;
}

const returnPathLimit = 8192;
// One UTF-16 code unit may need three percent-encoded UTF-8 bytes.
const encodedReturnLimit = returnPathLimit + '&deploymentEvent='.length + 9 * maxDeploymentEventLength;

export function canonicalServicesReturnPath(value: string | null | undefined) {
  const prefix = `${applicationRoutePaths.services}?`;
  if (!value || value.length > encodedReturnLimit || !value.startsWith(prefix) || /[#\\\r\n]/u.test(value))
    return undefined;
  const query = parseServicesQuery(new URLSearchParams(value.slice(prefix.length)));
  if (!servicesExactWindow(query) || !normalizeInvestigationTimeZone(query.timeZone)) return undefined;
  if (query.entityId != null && !/^[1-9]\d*$/u.test(query.entityId)) return undefined;
  if (
    value.length > returnPathLimit &&
    buildServicesPath({ ...query, deploymentEvent: undefined }).length > returnPathLimit
  )
    return undefined;
  const canonical = buildServicesPath(query);
  return canonical === value ? canonical : undefined;
}

function serviceTimeBound([value, ...rest]: string[]) {
  return value && !rest.length && /^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value))
    ? Number(value)
    : NaN;
}
