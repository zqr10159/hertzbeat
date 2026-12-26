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

import { applicationRoutePaths } from './app-paths';
import {
  buildServicesPath,
  canonicalServicesReturnPath,
  parseServicesQuery,
  type ServicesQuery
} from './services-path';
import { serviceVisitScope, type CatalogState } from './use-catalog-location';

export type ServiceLocation = { state: CatalogState | undefined; owner: string };

export function servicePathQuery(path: string) {
  const prefix = applicationRoutePaths.services + '?';
  if (!path.startsWith(prefix)) return;
  return parseServicesQuery(new URLSearchParams(path.slice(prefix.length)));
}

const dimensions = ['serviceName', 'serviceNamespace', 'environment', 'instance'] as const;

function sameServiceIdentity(source: ServicesQuery, next: ServicesQuery) {
  return (
    source.entityId === next.entityId &&
    source.monitorId === next.monitorId &&
    dimensions.every(key => source[key] === next[key])
  );
}

// A resolved deployment may supply missing hints, but must never replace a known dimension.
function matchesResolvedDeployment(source: ServicesQuery, next: ServicesQuery) {
  if (!(source.monitorId || source.entityId || source.resolve)) return false;
  if (next.entityId && source.entityId !== next.entityId) return false;
  if (next.monitorId || !next.serviceName) return false;
  return dimensions.every(key => source[key] === undefined || source[key] === next[key]);
}

export function matchesServiceVisit(source: ServicesQuery, next: ServicesQuery) {
  return (
    source.start === next.start &&
    source.end === next.end &&
    (source.timeZone ?? 'UTC') === (next.timeZone ?? 'UTC') &&
    (sameServiceIdentity(source, next) || matchesResolvedDeployment(source, next))
  );
}

export function catalogForVisit(query: ServicesQuery, location: ServiceLocation, changes?: string): CatalogState {
  const { state, owner } = location;
  return { ...state, serviceVisit: { owner, scope: serviceVisitScope(query), ...(changes && { changes }) } };
}

export function serviceEntryState<T extends CatalogState>(path: string, state: T, owner: string) {
  const query = servicePathQuery(path);
  return query ? { ...state, serviceVisit: { owner, scope: serviceVisitScope(query) } } : state;
}

function previousSelection(next: ServicesQuery, location: ServiceLocation) {
  const path = location.state?.serviceVisit?.changes;
  if (!path) return;
  const query = servicePathQuery(path);
  if (query?.section && query.anchor === next.anchor && matchesServiceVisit(query, next))
    return { path, state: catalogForVisit(query, location) };
}

export function serviceSectionTarget(current: ServicesQuery, next: ServicesQuery, location: ServiceLocation) {
  const path = buildServicesPath(next);
  const same = matchesServiceVisit(current, next);
  if (!same && !sameServiceIdentity(current, next)) return { path, state: undefined };
  if (same && !current.section && next.section) {
    const previous = previousSelection(next, location);
    if (previous) return previous;
  }
  const previous =
    same && current.section && !next.section
      ? canonicalServicesReturnPath(buildServicesPath({ ...current, timeZone: current.timeZone ?? 'UTC' }))
      : undefined;
  return { path, state: catalogForVisit(next, location, previous) };
}
