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

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { z } from 'zod';
import { useSession } from '@/core/auth/session-context';
import { applicationRoutePaths, buildMonitorDetailPath, entityRoutePaths } from './app-paths';
import {
  canonicalServicesReturnPath,
  parseServicesQuery,
  servicesExactWindow,
  type ServicesQuery
} from './services-path';

const investigation = z.object({
  start: z.number().int().positive(),
  end: z.number().int().positive(),
  timeZone: z.string(),
  returnTo: z.string().max(8192)
});
const serviceInvestigation = z
  .discriminatedUnion('kind', [
    investigation.extend({
      kind: z.literal('alert'),
      alertId: z.number().int().positive(),
      evidenceEnd: z.number().int().positive().optional()
    }),
    investigation.extend({
      kind: z.literal('monitor'),
      monitorId: z.number().int().positive(),
      metric: z.string().max(1024),
      history: z.string().max(4),
      refresh: z.number().int().nonnegative()
    })
  ])
  .refine(({ start, end, timeZone }) => !!servicesExactWindow({ start, end, timeZone }));

export type ServiceInvestigationOrigin = z.infer<typeof serviceInvestigation>;

export function monitorInvestigationPath(origin: Extract<ServiceInvestigationOrigin, { kind: 'monitor' }>) {
  const params = new URLSearchParams({
    history: origin.history,
    refresh: String(origin.refresh),
    returnTo: origin.returnTo
  });
  if (origin.metric) params.set('metric', origin.metric);
  return buildMonitorDetailPath(origin.monitorId) + '?' + params.toString();
}

export const catalogStateSchema = z.object({
  serviceVisit: z
    .object({
      owner: z.string().max(2048),
      scope: z.string().max(8192),
      changes: z
        .string()
        .refine(path => !!canonicalServicesReturnPath(path))
        .optional()
    })
    .optional(),
  serviceInvestigation: serviceInvestigation.optional().catch(undefined),
  serviceMapSearch: z
    .string()
    .max(8192)
    .startsWith('?')
    .refine(search => new URLSearchParams(search).get('sourceKind') === 'otlp-trace-call')
    .optional()
    .catch(undefined),
  serviceListSearch: z.string().max(8192).startsWith('?').optional().catch(undefined),
  catalogDrawerEntry: z.literal(true).optional().catch(undefined),
  catalogReturn: z
    .string()
    .max(8192)
    .refine(path => path === entityRoutePaths.list || path.startsWith(entityRoutePaths.list + '?'))
    .optional()
    .catch(undefined)
});

export type CatalogState = z.infer<typeof catalogStateSchema>;

export function serviceVisitScope(query: ServicesQuery) {
  return JSON.stringify([
    query.entityId,
    query.monitorId,
    query.serviceName,
    query.serviceNamespace,
    query.environment,
    query.instance,
    query.observed,
    query.start,
    query.end,
    query.timeZone ?? 'UTC',
    query.anchor
  ]);
}

export function useServiceOwner() {
  const { session } = useSession();
  return JSON.stringify([session?.workspaceId, session?.username]);
}

export function useCatalogLocation() {
  const location = useLocation();
  const owner = useServiceOwner();
  const state = useMemo(() => {
    const parsed = catalogStateSchema.safeParse(location.state).data;
    const visit = parsed?.serviceVisit;
    if (!visit) return parsed;
    if (owner !== visit.owner || location.pathname !== applicationRoutePaths.services) return;
    const query = parseServicesQuery(new URLSearchParams(location.search));
    return serviceVisitScope(query) === visit.scope ? parsed : undefined;
  }, [location.pathname, location.search, location.state, owner]);
  return { ...location, state, owner };
}
