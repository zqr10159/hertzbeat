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

import { z } from 'zod';
import { apiMessageGet } from '@/core/http/api-message';
import { isLogRecordUid } from '@/shared/query-context/log-record-uid';

import { normalizeDeliveryUrl } from '@/shared/service-catalog/delivery-url';

const hash = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const text = z.string().min(1);
const commitRange = z.object({
  commits: z
    .array(hash)
    .max(20)
    .refine(commits => new Set(commits).size === commits.length),
  truncated: z.boolean()
});
const comparison = z.object({
  repositoryUrl: text.refine(url => normalizeDeliveryUrl(url, 'suggestion') === url),
  source: text,
  eventId: text,
  baselineVersion: text,
  baselineRevision: hash,
  baselineSource: text,
  baselineEventId: text,
  state: z.enum(['changed', 'existing', 'unchanged']),
  range: commitRange.optional()
});
const response = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('matched'),
    commit: hash,
    revision: hash,
    release: z.string().min(1),
    path: z.string().min(1).max(1024),
    line: z.number().int().positive(),
    uid: z.string().refine(isLogRecordUid),
    firstNs: z
      .string()
      .regex(/^[1-9]\d{0,18}$/u)
      .refine(value => BigInt(value) <= 9223372036854775807n),
    authored: z.iso.datetime({ offset: true }),
    nearby: z.array(hash).max(6),
    comparison: comparison.optional()
  }),
  z.object({
    state: z.enum([
      'missing',
      'unconfigured',
      'insufficient',
      'ambiguous',
      'unavailable',
      'unverified_revision',
      'over_budget'
    ])
  })
]);
const result = response.refine(row => {
  if (row.state !== 'matched' || !row.comparison?.range) return true;
  const { baselineRevision, range, state } = row.comparison;
  return (
    baselineRevision.length === row.revision.length &&
    row.commit.length === row.revision.length &&
    (!range.truncated || range.commits.length > 0) &&
    range.commits.every(sha => sha.length === row.revision.length && sha !== baselineRevision) &&
    (state !== 'existing' || !range.commits.includes(row.commit))
  );
});
export type MatchedCommit = Extract<z.infer<typeof result>, { state: 'matched' }>;

export function issueSuspectPath(scope: string, id: string) {
  const url = new URL(scope, 'http://local');
  const source = url.searchParams.get('source');
  const params = new URLSearchParams();
  if (source) params.set('source', source);
  return url.pathname + '/' + encodeURIComponent(id) + '/suspect-commit' + (params.size ? '?' + params.toString() : '');
}

export async function readIssueSuspect(path: string, signal: AbortSignal) {
  return result.parse(await apiMessageGet(path, { signal, preserveErrorEnvelope: true }));
}
