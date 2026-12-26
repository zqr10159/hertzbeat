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

import { buildServicesPath } from '@/shared/navigation/services-path';
import type { ServiceInvestigationOrigin } from '@/shared/navigation/use-catalog-location';
import type { MonitorMetricWorkbenchController } from './monitor-detail-model';

export function buildMonitorChangesLink(
  monitorId: number | undefined,
  metrics: MonitorMetricWorkbenchController['state'],
  returnTo: string
) {
  const { investigation, metricKey, selectedHistoryChart, history, refreshSeconds } = metrics;
  if (!monitorId || !('window' in investigation)) return;
  const { from: start, to: end, timeZone } = investigation.window;
  const serviceInvestigation: ServiceInvestigationOrigin = {
    kind: 'monitor',
    monitorId,
    start,
    end,
    timeZone,
    returnTo,
    history: selectedHistoryChart?.history ?? history,
    metric: metricKey,
    refresh: refreshSeconds
  };
  const path = buildServicesPath({
    section: 'changes',
    monitorId: String(monitorId),
    resolve: true,
    start,
    end,
    timeZone
  });
  return { path, state: { serviceInvestigation } };
}
