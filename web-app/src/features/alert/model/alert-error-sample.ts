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
import { logSeverityCategory, logSeverityLabel } from '@/shared/log-severity';
import type { AlertInvestigationLogRecord, AlertInvestigationSnapshot } from './alert-investigation-contract';
import { alertLifecycle } from './alert-investigation-header';

function closestError(snapshot: AlertInvestigationSnapshot) {
  const { anchor, evidenceEnd } = alertLifecycle(snapshot);
  let closest: { record: AlertInvestigationLogRecord; delta: bigint } | undefined;
  const trigger = BigInt(anchor) * 1_000_000n;
  const stop = BigInt(evidenceEnd + 1) * 1_000_000n;
  for (const record of snapshot.logs.records) {
    const severity = logSeverityCategory(record.severityNumber) ?? logSeverityLabel(record);
    if (severity !== 'ERROR' && severity !== 'FATAL') continue;
    const time = BigInt(record.timeUnixNano);
    if (time >= stop) continue;
    const delta = time < trigger ? trigger - time : time - trigger;
    if (!closest || delta < closest.delta || (delta === closest.delta && time <= trigger)) closest = { record, delta };
  }
  return closest?.record;
}

function displayIdentifier(value: string | undefined) {
  if (!value || !/^[\p{L}\d_.$+:-]{1,128}$/u.test(value) || isSensitiveFieldName(value)) return;
  return value;
}

export function alertErrorSample(snapshot: AlertInvestigationSnapshot) {
  const { logs, traces, identity } = snapshot;
  const record = logs.state === 'ready' && closestError(snapshot);
  if (!record) return;
  const { traceId, attributes, resourceAttributes } = record;
  const related =
    traceId && !/^0+$/u.test(traceId) && traces.state === 'ready'
      ? traces.traces.filter(row => row.traceId === traceId && row.serviceName === identity.identity?.serviceName)
      : [];
  const status = attributes['http.response.status_code'];
  return {
    record,
    severity: logSeverityCategory(record.severityNumber) ?? logSeverityLabel(record),
    trace: related.length === 1 ? related[0] : undefined,
    timestamp: Number(BigInt(record.timeUnixNano) / 1_000_000n),
    version: displayIdentifier(resourceAttributes['service.version']),
    exception: displayIdentifier(attributes['exception.type']),
    http: status && /^[1-5]\d\d$/u.test(status) ? 'HTTP ' + status : undefined
  };
}
