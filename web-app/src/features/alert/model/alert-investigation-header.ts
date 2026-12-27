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

import { isSensitiveFieldName } from '@/core/security/sensitive-field';

import type { AlertInvestigationSnapshot } from './alert-investigation-contract';

export function alertLifecycle({ alert, window }: AlertInvestigationSnapshot) {
  const { status, startAt, endAt } = alert;
  const { anchor } = window;
  const ordered = startAt === null || startAt <= anchor;
  const resolvedAt = status === 'resolved' && ordered && endAt !== null && endAt > anchor ? endAt : null;
  return {
    startedAt: startAt !== null && startAt < anchor ? startAt : null,
    anchor,
    resolvedAt,
    // Evidence queries include their last millisecond. Recovery itself is outside the failure interval.
    evidenceEnd: resolvedAt === null ? window.end : Math.min(window.end, resolvedAt - 1)
  };
}

export function linkedMonitorName(id: number | null | undefined, labels: Record<string, string> | null) {
  if (!id) return;
  const name = labels?.instancename?.trim();
  return name && /^[\p{L}\d_.: -]{1,128}$/u.test(name) && !isSensitiveFieldName(name) ? name : '#' + id;
}

export function alertDescription({ name, summary, content }: AlertInvestigationSnapshot['alert']) {
  // HTTP targets may carry signed query parameters. Keep only the path, even in accessible text.
  const text = (summary?.trim() || content?.trim())?.replace(/(\/[^\s?#]*)[?#]\S*/gu, '$1').trim();
  if (!text || text === name || isSensitiveFieldName(text)) return;
  if (/@|\b(?:basic|bearer|cookie|passwd|session(?:[ _-]?id)?|private[ _-]?key)\b|[a-z0-9_-]{32,}/iu.test(text)) return;
  const characters = Array.from(text);
  return characters.length > 180 ? characters.slice(0, 179).join('') + '…' : text;
}

export function formatResolutionDuration(milliseconds: number, locale: string) {
  const format = (value: number, unit: string) =>
    new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 3 }).format(
      value
    );
  if (milliseconds < 1_000) return format(milliseconds, 'millisecond');
  const parts: string[] = [];
  let remaining = milliseconds;
  for (const [unit, width] of [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000]
  ] as const) {
    const amount = Math.floor(remaining / width);
    if (amount) parts.push(format(amount, unit));
    remaining %= width;
  }
  if (remaining) parts.push(format(remaining / 1_000, 'second'));
  return parts.join(' ');
}
