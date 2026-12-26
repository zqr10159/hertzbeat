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

import type { ServiceInsight } from './service-insights';
import type { ServiceLogInsights } from './service-log-insights';

type Population = ServiceInsight['cohort'] | ServiceLogInsights['findings'][number]['cohort'];
export function formatMeasure(kind: ServiceInsight['kind'], group: Population, locale: string) {
  if (kind === 'ERROR_RATE' || 'logs' in group) {
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
      group.errors / ('logs' in group ? group.logs : group.requests)
    );
  }
  if (group.meanLatencyMs === null) return '—';
  return new Intl.NumberFormat(locale, { style: 'unit', unit: 'millisecond', maximumFractionDigits: 2 }).format(
    group.meanLatencyMs
  );
}
