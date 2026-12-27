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

import { skipToken, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';

import { loadMonitorInvestigation } from '@/features/monitor';
import { loadAlertInvestigation } from '../api/alert-investigation-api';
import type { AlertInvestigationSnapshot, CurrentAlertStatus } from '../model/alert-investigation-contract';
import { alertInvestigationQueryKeys } from './alert-investigation-query-keys';

export function useCurrentAlert(key: QueryKey, snapshot: AlertInvestigationSnapshot | undefined, updatedAt: number) {
  const client = useQueryClient();
  const active =
    snapshot && ['firing', 'pending', 'acknowledged'].includes(snapshot.alert.status ?? '') ? snapshot : undefined;
  const monitorId = active?.identity.identity?.monitorId;
  const query = useQuery({
    queryKey: alertInvestigationQueryKeys.current(key, active?.window.anchor, monitorId, active?.alert.status),
    queryFn: active
      ? async ({ signal }) => {
          const checkedAt = Date.now();
          const reading = await readMonitor(active, checkedAt, signal);
          const { alertId, window } = active;
          const confirmed = reading?.confirmed;
          // Only five alerts are previewed. Absence or a successful collection cannot establish recovery.
          const checkDetail =
            !confirmed && checkedAt - updatedAt >= 5_000 && !client.isFetching({ queryKey: key, exact: true });
          if (checkDetail) {
            const next = await loadAlertInvestigation(alertId, { from: window.start, to: window.end }, signal);
            if (next.window.anchor !== window.anchor) throw new Error('Alert trigger changed');
            if (!signal.aborted && next.alert.status !== active.alert.status) {
              client.setQueryData<AlertInvestigationSnapshot>(key, old => (old === active ? next : old));
            }
          }
          return { checkedAt: confirmed || checkDetail ? checkedAt : updatedAt, ...reading };
        }
      : skipToken,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: query => (query.state.data?.confirmed ? 10_000 : 60_000)
  });
  const current = active && currentStatus(updatedAt, query.isError || query.isPaused, query.data);
  return { current, refresh: () => active && query.refetch() };
}

async function readMonitor(active: AlertInvestigationSnapshot, to: number, signal: AbortSignal) {
  const id = active.identity.identity?.monitorId;
  if (!id) return;
  const monitor = await loadMonitorInvestigation(id, { from: to - 900_000, to }, signal).catch(() => undefined);
  signal.throwIfAborted();
  const collection = monitor?.collection;
  return {
    confirmed:
      active.alert.status === 'firing' &&
      monitor?.alerts.previews.some(item => item.id === active.alertId && item.activeAt === active.window.anchor),
    collection: collection?.state === 'ready' ? collection.event : (collection?.state ?? 'unavailable')
  };
}

function currentStatus(
  updatedAt: number,
  failed: boolean,
  data?: Omit<CurrentAlertStatus, 'failed'>
): CurrentAlertStatus {
  return {
    checkedAt: Math.max(updatedAt, data?.checkedAt ?? 0),
    failed,
    collection: failed ? undefined : data?.collection
  };
}
