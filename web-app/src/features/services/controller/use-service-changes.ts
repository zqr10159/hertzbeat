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
import { useNavigate } from 'react-router-dom';
import { useSession } from '@/core/auth/session-context';
import {
  buildServicesPath,
  parseServicesQuery,
  servicesExactWindow,
  type ServicesQuery
} from '@/shared/navigation/services-path';
import { serviceSectionTarget } from '@/shared/navigation/service-visit';
import { useCatalogLocation } from '@/shared/navigation/use-catalog-location';
import {
  createGlobalTimeState,
  globalTimeWindow,
  updateGlobalRange,
  useSharedTimeOptional,
  type GlobalTimeRange
} from '@/shared/time';
import { changesParams, loadChanges } from '../api/service-changes';
import { exactChangeQuery } from '../model/service-changes';
import { observedServiceOrigin } from '../model/services-navigation';
import { servicesQueryKeys } from './services-query-keys';

export function useServiceSections() {
  const navigate = useNavigate();
  const location = useCatalogLocation();
  return (query: ServicesQuery, replace = false) => {
    const current = parseServicesQuery(new URLSearchParams(location.search));
    const { path, state } = serviceSectionTarget(current, query, location);
    void navigate(path, { state, replace, preventScrollReset: replace });
  };
}

export function useChangeWindow(query: ServicesQuery | undefined, workspace: string | null | undefined) {
  const scope = query && changesParams(query);
  const read = useQuery({
    queryKey: servicesQueryKeys.changes(workspace ?? '', scope),
    queryFn: query && workspace && scope ? ({ signal }) => loadChanges(query, workspace, signal) : skipToken,
    retry: false
  });
  return { scope, read };
}

export function useServiceChangeRead(query: ServicesQuery) {
  const workspace = useSession().session?.workspaceId;
  const { scope, read } = useChangeWindow(query, workspace);
  const window = servicesExactWindow(query);
  const data = read.isError ? undefined : read.data;
  const deployment = data?.identity ? exactChangeQuery(query, data.identity) : undefined;
  return { data, read, window, workspace, scope, deployment };
}

export function useServiceChanges(query: ServicesQuery) {
  const open = useServiceSections();
  return {
    ...useServiceChangeRead(query),
    open,
    select: (deploymentEvent: string) =>
      open(
        {
          ...query,
          deploymentEvent,
          inspect: undefined,
          insightSource: query.inspect ? undefined : query.insightSource
        },
        true
      )
  };
}

export function useServiceDetailHeader(query: ServicesQuery) {
  const { state } = useCatalogLocation();
  const open = useServiceSections();
  const window = servicesExactWindow(query);
  const client = useQueryClient();
  const time = useSharedTimeOptional();
  const origin = observedServiceOrigin(query, state);
  const directory = buildServicesPath({
    start: query.start,
    end: query.end,
    timeZone: query.timeZone,
    view: query.view,
    environmentFilter: query.environmentFilter ?? (query.observed ? query.environment : undefined),
    search: query.search,
    pageIndex: query.pageIndex,
    sort: query.sort,
    order: query.order
  });
  return {
    origin,
    directory,
    window,
    refresh: () => {
      time?.requestRefresh();
      void client.invalidateQueries({ queryKey: servicesQueryKeys.all });
    },
    changeRange: (range: GlobalTimeRange) => {
      const now = Date.now();
      const { from, to } = globalTimeWindow(updateGlobalRange(createGlobalTimeState(now), range, now));
      open({ ...query, start: from, end: to, anchor: undefined, deploymentEvent: undefined, inspect: undefined });
    }
  };
}
