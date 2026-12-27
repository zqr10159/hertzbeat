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

import { alertInvestigationPath, alertRoutePaths, normalizeAlertCenterReturnTo } from '@/shared/navigation/app-paths';
import {
  normalizeInvestigationTimeZone,
  type ExactTimeWindow,
  type InvestigationTimeWindow
} from '@/shared/query-context';

import type { AlertRecord } from './alert-model';

const afterTrigger = 15 * 60_000;
const lastTimestamp = 8_640_000_000_000_000;
const maximumWindowMilliseconds = 24 * 60 * 60_000;

export function alertWindowAt(anchor: number | null, minutesBefore = 60) {
  if (anchor == null || !validTimestamp(anchor)) return;
  const window = {
    from: Math.max(1, anchor - minutesBefore * 60_000),
    to: Math.min(lastTimestamp, anchor + afterTrigger)
  };
  return isAlertWindow(window, anchor) ? window : undefined;
}

export function isAlertWindow({ from, to }: ExactTimeWindow, anchor: number) {
  return validWindow(from, to) && from <= anchor && anchor < to;
}

export type AlertInvestigationRoute =
  { kind: 'invalid' } | { kind: 'ready'; alertId: number; window: InvestigationTimeWindow; returnTo: string };

export function buildAlertInvestigationPath(
  alert: Pick<AlertRecord, 'id' | 'activeAt' | 'startAt'>,
  timeZone: string,
  returnTo?: string
) {
  const window = alertWindowAt(alert.activeAt ?? alert.startAt);
  const normalizedTimeZone = normalizeInvestigationTimeZone(timeZone);
  if (!validAlertId(alert.id) || !window || !normalizedTimeZone) return undefined;
  return alertInvestigationPath({
    alertId: alert.id,
    start: window.from,
    end: window.to,
    timeZone: normalizedTimeZone,
    returnTo
  });
}

export function readAlertInvestigationRoute(
  alertIdParam: string | undefined,
  params: URLSearchParams
): AlertInvestigationRoute {
  const alertId = positiveInteger(alertIdParam);
  const from = positiveInteger(params.get('start') ?? undefined);
  const to = positiveInteger(params.get('end') ?? undefined);
  const timeZone = normalizeInvestigationTimeZone(params.get('timeZone'));
  if (alertId == null || from == null || to == null || !validWindow(from, to) || !timeZone) {
    return { kind: 'invalid' };
  }
  return {
    kind: 'ready',
    alertId,
    window: { from, to, timeZone },
    returnTo: normalizeAlertCenterReturnTo(params.get('returnTo')) ?? alertRoutePaths.center
  };
}

function validAlertId(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function validTimestamp(value: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= lastTimestamp;
}

function positiveInteger(value: string | undefined) {
  if (!value || !/^\d+$/u.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function validWindow(from: number, to: number) {
  return validTimestamp(from) && validTimestamp(to) && to > from && to - from <= maximumWindowMilliseconds;
}
