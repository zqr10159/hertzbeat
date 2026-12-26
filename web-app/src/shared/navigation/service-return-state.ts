/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { applicationRoutePaths, buildMonitorDetailPath, monitorRoutePaths, parseInternalRouteUrl } from './app-paths';
import { buildServicesPath, canonicalServicesReturnPath, type ServicesQuery } from './services-path';
import { catalogForVisit, matchesServiceVisit, servicePathQuery, type ServiceLocation } from './service-visit';
import { catalogStateSchema, serviceVisitScope } from './use-catalog-location';

const endpointFocus = z.object({
  node: z.string().max(4096),
  service: z.string().max(1024),
  resource: z.string().max(4096).nullish()
});

const endpointFlow = z.object({
  identity: z.string().max(16384).optional(),
  expanded: z.boolean().optional(),
  bounds: z.object({ start: endpointFocus.optional(), end: endpointFocus.optional() }).optional(),
  target: z.object({ kind: z.enum(['node', 'edge']), id: z.string().max(8192) }).nullish(),
  resource: z.string().max(4096).nullish()
});

const serviceReturn = z.object({
  serviceMapReturn: z
    .object({
      path: z.string().refine(path => !!canonicalServicesReturnPath(path)),
      evidence: z
        .string()
        .refine(path => !!canonicalServicesReturnPath(path))
        .optional(),
      catalog: catalogStateSchema.optional(),
      endpointFlow: endpointFlow.optional()
    })
    .refine(({ path, catalog }) => {
      const visit = catalog?.serviceVisit;
      if (!visit) return true;
      const query = servicePathQuery(path);
      return !!query && visit.scope === serviceVisitScope(query);
    })
});

export function serviceReturnState(path: string, state: unknown) {
  const pending = serviceReturn.safeParse(state).data?.serviceMapReturn;
  if (!pending || pending.path !== path) return;
  // The destination validates the flow selection against its user, workspace and endpoint scope.
  return { ...pending.catalog, ...(pending.endpointFlow && { endpointFlow: pending.endpointFlow }) };
}

const identityFields = ['serviceName', 'serviceNamespace', 'environment', 'entityId', 'monitorId'] as const;
const visitFields = ['servicesReturnTo', 'signal', 'source', 'namespace', ...identityFields];

function matchesEvidence(params: URLSearchParams, source: ServicesQuery) {
  return identityFields.every(key => {
    const value = params.get(key) ?? (key === 'serviceNamespace' ? params.get('namespace') : null);
    if (value === null) return true;
    if (source[key] !== undefined) return value === source[key];
    return !source.observed || !!source.resolve || !!source.entityId;
  });
}

export function exploreServicePath(params: URLSearchParams) {
  if (!params.has('servicesReturnTo') || params.has('savedView')) return;
  if ((params.get('source') ?? 'external') !== 'external' || visitFields.some(key => params.getAll(key).length > 1))
    return;
  if (params.has('namespace') && params.has('serviceNamespace')) return;
  const path = canonicalServicesReturnPath(params.get('servicesReturnTo'));
  const source = path && servicePathQuery(path);
  return source && matchesEvidence(params, source) ? path : undefined;
}

function matchesExplorePath(path: string, pending: z.infer<typeof serviceReturn>['serviceMapReturn']) {
  const prefix = applicationRoutePaths.explore + '?';
  if (!path.startsWith(prefix) || /[#\\\r\n]/u.test(path)) return false;
  const params = new URLSearchParams(path.slice(prefix.length));
  if (exploreServicePath(params) !== pending.path) return false;
  if (!pending.evidence) return true;
  const source = servicePathQuery(pending.path)!;
  const evidence = servicePathQuery(pending.evidence)!;
  return matchesServiceVisit(source, evidence) && matchesEvidence(params, evidence);
}

export function exploreServiceState(current: string, next: string, state: unknown, owner?: string) {
  if (!state) return;
  const pending = serviceReturn.safeParse(state).data?.serviceMapReturn;
  if (!pending || !matchesExplorePath(current, pending)) return;
  const visit = pending.catalog?.serviceVisit;
  if (visit && visit.owner !== owner) return;
  if (next === pending.path) return serviceReturnState(next, state);
  if (matchesExplorePath(next, pending)) return { serviceMapReturn: pending };
}

const monitorReturn = z.object({
  serviceMonitorReturn: z.object({
    monitorId: z.string(),
    path: z.string().refine(path => !!canonicalServicesReturnPath(path)),
    catalog: catalogStateSchema
  })
});

export function serviceMonitorReturn(state: unknown, id: number | undefined, owner: string) {
  const pending = monitorReturn.safeParse(state).data?.serviceMonitorReturn;
  if (!id || !pending || pending.monitorId !== String(id) || pending.catalog.serviceVisit?.owner !== owner) return;
  const query = servicePathQuery(pending.path);
  if (!query?.section || serviceVisitScope(query) !== pending.catalog.serviceVisit.scope) return;
  return { ...pending, window: { from: query.start!, to: query.end!, timeZone: query.timeZone! } };
}

function monitorTarget(to: string, source: ServicesQuery | undefined, location: ServiceLocation) {
  const monitorId = to.slice(monitorRoutePaths.list.length + 1);
  if (
    !/^[1-9]\d*$/u.test(monitorId) ||
    !Number.isSafeInteger(Number(monitorId)) ||
    buildMonitorDetailPath(monitorId) !== to
  )
    return;
  if (!source?.section) return { to };
  const path = canonicalServicesReturnPath(buildServicesPath({ ...source, timeZone: source.timeZone ?? 'UTC' }));
  if (!path) return { to };
  return { to, state: { serviceMonitorReturn: { monitorId, path, catalog: catalogForVisit(source, location) } } };
}

export function serviceEvidenceTarget(to: string, source: ServicesQuery | undefined, location: ServiceLocation) {
  if (to.startsWith(monitorRoutePaths.list + '/')) return monitorTarget(to, source, location);
  const url = parseInternalRouteUrl(to);
  if (!url || !to.startsWith(applicationRoutePaths.explore + '?') || url.hash || /[\\\r\n]/u.test(to)) return;
  if (!source) return { to };
  return exploreTarget(url, source, location);
}

function exploreTarget(url: URL, source: ServicesQuery, location: ServiceLocation) {
  const params = url.searchParams;
  const evidence = exploreServicePath(params);
  const selected = evidence && servicePathQuery(evidence);
  if (!selected || !matchesServiceVisit(source, selected) || source.section !== selected.section) {
    params.delete('servicesReturnTo');
    return { to: url.pathname + url.search };
  }
  const original = source.section ? changesReturnQuery(source, selected) : selected;
  const path = buildServicesPath(original);
  if (path !== evidence) params.set('servicesReturnTo', path);
  const catalog = catalogForVisit(original, location, location.state?.serviceVisit?.changes);
  const serviceMapReturn = { path, catalog, ...(path !== evidence && { evidence }) };
  return { to: url.pathname + url.search, state: { serviceMapReturn } };
}

function changesReturnQuery(source: ServicesQuery, selected: ServicesQuery) {
  return {
    ...source,
    timeZone: source.timeZone ?? 'UTC',
    insightSource: selected.insightSource ?? source.insightSource,
    runtimeMetric: selected.runtimeMetric ?? source.runtimeMetric
  };
}
