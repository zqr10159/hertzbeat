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

import { buildExplorePath } from '@/features/explore';

import { alertWindowAt } from './alert-investigation-route';
import type { AlertRecord } from './alert-model';
import { exactAlertServiceLabel } from './alert-service-labels';

const alertTelemetrySignals = ['metrics', 'logs', 'traces'] as const;

export type AlertTelemetryHandoff = {
  signal: (typeof alertTelemetrySignals)[number];
  path: string;
};

export function alertTelemetryHandoffs(alert: AlertRecord): AlertTelemetryHandoff[] {
  const scope = exactTelemetryScope(alert.labels);
  if (!scope) return [];
  const window = alertWindowAt(alert.activeAt ?? alert.startAt);
  if (!window) return [];
  return alertTelemetrySignals.map(signal => ({
    signal,
    path: buildExplorePath({ signal, timeRange: 'last-30m', ...scope, start: window.from, end: window.to })
  }));
}

function exactTelemetryScope(labels: AlertRecord['labels']) {
  if (!labels) return null;
  const serviceName = exactAlertServiceLabel('serviceName', labels);
  const serviceNamespace = exactAlertServiceLabel('serviceNamespace', labels);
  const environment = exactAlertServiceLabel('environment', labels);
  if (!serviceName || serviceNamespace === null || environment === null) return null;
  return {
    serviceName,
    ...(serviceNamespace ? { serviceNamespace } : {}),
    ...(environment ? { environment } : {})
  };
}
