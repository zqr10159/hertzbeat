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

import type { ExactTimeWindow } from '@/shared/query-context';
import type { ChangePoint } from './service-changes';

export const measures = ['errorRate', 'requests', 'latencyP95'] as const;
export type Measure = (typeof measures)[number];

export type TimelineZoom = {
  onZoom: (range: ExactTimeWindow, measure: Measure) => void;
  onReset: (() => void) | undefined;
  measure: Measure | undefined;
};

function valueOf(row: ChangePoint, metric: Measure) {
  if (metric === 'latencyP95') return row.latencyP95Ms;
  if (metric === 'requests') return row.requests;
  return row.requests ? row.errors / row.requests : null;
}

function measurement(metric: Measure, locale: string) {
  const formatter = new Intl.NumberFormat(locale, {
    style: metric === 'errorRate' ? 'percent' : 'decimal',
    maximumFractionDigits: 2
  });
  return (value: number) => formatter.format(value) + (metric === 'latencyP95' ? ' ms' : '');
}

type Series = { start: number; end: number; timeZone: string; measure: Measure; trend: ChangePoint[] };

export function timelineSeries({ start, end, timeZone, measure, trend }: Series, locale: string) {
  const calendar = new Intl.DateTimeFormat(locale, { timeZone });
  const crossesDate = calendar.format(start) !== calendar.format(end);
  const stamp = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(crossesDate ? { month: '2-digit', day: '2-digit' } : {}),
    ...(end - start < 300_000 ? { second: '2-digit' } : {})
  });
  const position = (time: number) => (100 * (time - start)) / (end - start);
  const samples = trend.flatMap(row => {
    const value = valueOf(row, measure);
    return value == null ? [] : [{ time: row.time, value }];
  });
  const peak = Math.max(0, ...samples.map(sample => sample.value));
  const label = measurement(measure, locale);
  return { position, samples, peak, stamp, label };
}
