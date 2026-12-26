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

import type { Location, NavigateFunction, SetURLSearchParams } from 'react-router-dom';
import type { LogAskTimePatch } from '../model/log-ask-window';
import type { ExactTimeWindow, QueryContext } from '@/shared/query-context';
import { exploreServiceState } from '@/shared/navigation/service-return-state';
import {
  buildExplorePath,
  mergeExploreContextChanges,
  mergeExploreQuery,
  mergeManualExploreQuery,
  querySubmissionTimePatch,
  type ExploreQuery,
  type ExploreQueryPatch
} from '../model/explore-model';

import { metricSessionFromLocation } from '../model/metric-session-entry';

export function exploreQueryNavigation(
  query: ExploreQuery,
  context: QueryContext,
  window: ExactTimeWindow | undefined,
  update: (path: string, immediate?: boolean) => void
) {
  return {
    updateQuery: (changes: ExploreQueryPatch) => {
      const timePatch =
        changes.signal && changes.signal !== query.signal ? querySubmissionTimePatch(query, window) : {};
      const next = mergeExploreQuery(query, mergeExploreContextChanges(context, { ...changes, ...timePatch }));
      update(buildExplorePath(next));
    },
    updateManualQuery: (changes: ExploreQueryPatch, proposedTime?: LogAskTimePatch) => {
      const manual = mergeManualExploreQuery(query, context, changes);
      const next = proposedTime
        ? mergeExploreQuery(manual, {
            ...proposedTime,
            ...(proposedTime.start == null
              ? {}
              : { windowMode: undefined, timeZone: query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone })
          })
        : manual;
      // Retire the previous result and its export in the same click that selects the new view.
      const analysisChanged =
        query.signal === 'logs' && next.signal === 'logs' && query.logAnalysis !== next.logAnalysis;
      update(buildExplorePath(next), analysisChanged);
    }
  };
}

export function updateExploreSearch(
  path: string,
  signal: ExploreQuery['signal'],
  location: Location,
  navigate: NavigateFunction,
  setSearchParams: SetURLSearchParams,
  immediate = false,
  owner?: string
) {
  const marker = path.indexOf('?');
  const nextSearch = new URLSearchParams(marker < 0 ? '' : path.slice(marker + 1));
  const options = searchOptions(location, path, immediate, owner);
  if (signal === 'logs' && location.hash === '#saved-queries') {
    void navigate({ pathname: location.pathname, search: `?${nextSearch.toString()}`, hash: location.hash }, options);
  } else {
    const metricSession =
      signal === 'metrics' && nextSearch.get('signal') === 'metrics' && !nextSearch.has('savedView')
        ? metricSessionFromLocation(location.state)
        : undefined;
    setSearchParams(nextSearch, metricSession ? { ...options, state: { ...options?.state, metricSession } } : options);
  }
}

function searchOptions(location: Location, path: string, immediate: boolean, owner: string | undefined) {
  const state = exploreServiceState(location.pathname + location.search, path, location.state, owner);
  if (!state && !immediate) return;
  return { ...(immediate && { flushSync: true }), ...(state && { state }) };
}
