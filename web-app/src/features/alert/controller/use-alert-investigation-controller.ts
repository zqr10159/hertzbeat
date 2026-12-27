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

import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useSession } from '@/core/auth/session-context';
import { servicesQueryRoot } from '@/shared/service-catalog/service-profile';
import { useSharedTimeOptional } from '@/shared/time';

import { loadAlertInvestigation } from '../api/alert-investigation-api';
import { AlertInvestigationContractError } from '../api/alert-investigation-schema';
import type { AlertInvestigationViewState } from '../model/alert-investigation-contract';
import { createAlertInvestigationPersesResults } from '../model/alert-investigation-perses-model';
import type { AlertInvestigationRoute } from '../model/alert-investigation-route';
import { useCurrentAlert } from './use-current-alert';
import { alertInvestigationQueryKeys } from './alert-investigation-query-keys';

export function useAlertInvestigationController(route: AlertInvestigationRoute) {
  const readyRoute = route.kind === 'ready' ? route : undefined;
  const client = useQueryClient();
  const session = useSession();
  const workspaceId = session.session?.workspaceId ?? undefined;
  const queryScope = readyRoute && workspaceId ? { readyRoute, workspaceId } : undefined;
  const time = useSharedTimeOptional();
  const refreshRevision = time?.refreshRevision ?? 0;
  const queryKey = queryScope
    ? alertInvestigationQueryKeys.detail(
        queryScope.workspaceId,
        queryScope.readyRoute.alertId,
        queryScope.readyRoute.window,
        refreshRevision
      )
    : ['alert-investigation', 'inactive'];
  const query = useQuery({
    queryKey,
    queryFn: queryScope
      ? ({ signal }) => loadAlertInvestigation(queryScope.readyRoute.alertId, queryScope.readyRoute.window, signal)
      : skipToken,
    retry: false,
    staleTime: 30_000
  });
  const snapshot = query.error ? undefined : query.data;
  const live = useCurrentAlert(queryKey, snapshot, query.dataUpdatedAt);
  const perses = useMemo(() => snapshot && createAlertInvestigationPersesResults(snapshot), [snapshot]);
  return {
    state: investigationState(route, query, session.loading, workspaceId, perses),
    current: live.current,
    changeWindow: time?.commitWindow,
    refreshing: query.isFetching,
    refetch: async () => {
      if (!queryScope) return;
      await Promise.all([
        query.refetch(),
        live.refresh(),
        client.invalidateQueries({ queryKey: servicesQueryRoot, type: 'active' })
      ]);
    }
  };
}

function investigationState(
  route: AlertInvestigationRoute,
  query: {
    data?: Awaited<ReturnType<typeof loadAlertInvestigation>> | undefined;
    error: Error | null;
  },
  sessionLoading: boolean,
  workspaceId: string | undefined,
  perses: ReturnType<typeof createAlertInvestigationPersesResults> | undefined
): AlertInvestigationViewState {
  if (route.kind !== 'ready') return { kind: 'invalid' as const };
  if (!workspaceId) return { kind: sessionLoading ? ('loading' as const) : ('unavailable' as const), route };
  if (query.error) {
    return {
      kind:
        query.error instanceof AlertInvestigationContractError ? ('contract_error' as const) : ('unavailable' as const),
      route
    };
  }
  if (!query.data || !perses) return { kind: 'loading' as const, route };
  return {
    kind: 'ready',
    route,
    snapshot: query.data,
    perses
  };
}
