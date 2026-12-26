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

import { useCallback, useMemo } from 'react';
import { useLocation, useSearchParams, type SetURLSearchParams } from 'react-router-dom';
import { serviceMonitorReturn } from '@/shared/navigation/service-return-state';
import { useServiceOwner } from '@/shared/navigation/use-catalog-location';

export function useMonitorServiceReturn(monitorId: number | undefined) {
  const state: unknown = useLocation().state;
  const owner = useServiceOwner();
  return useMemo(() => serviceMonitorReturn(state, monitorId, owner), [state, monitorId, owner]);
}

// Canonical metric selection and refresh changes otherwise replace the originating service visit.
export function useMonitorDetailSearch(monitorId: number | undefined) {
  const [params, write] = useSearchParams();
  const visit = useMonitorServiceReturn(monitorId);
  const update = useCallback<SetURLSearchParams>(
    (next, options) => {
      if (!visit) return write(next, options);
      const { monitorId, path, catalog } = visit;
      write(next, { ...options, state: { serviceMonitorReturn: { monitorId, path, catalog } } });
    },
    [write, visit]
  );
  return [params, update, visit] as const;
}
