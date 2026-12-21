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

import { dashboardGrids, dashboardPanelQueryPairs } from '@/platform/perses';
import type { HertzBeatDashboardDocument } from '@/platform/perses';

type Panel = HertzBeatDashboardDocument['spec']['panels'][string];
type Plugin = Panel['spec']['plugin'];
type PanelContext = Panel['spec']['queries'][0]['spec']['plugin']['spec']['query']['context'];
const dashboardMetricPanelKinds = ['TimeSeriesChart', 'StatChart', 'GaugeChart', 'Table'] as const;
const dashboardSignalMetricKinds = [
  ...dashboardMetricPanelKinds,
  'BarChart',
  'PieChart',
  'HistogramChart',
  'HeatMapChart',
  'TimeSeriesTable'
] as const;
export const dashboardPanelKinds = [
  ...dashboardSignalMetricKinds,
  'ScatterChart',
  'HertzBeatServiceMap',
  'Markdown',
  'LogsTable',
  'TraceTable',
  'TracingGanttChart'
] as const;
export type DashboardPanelKind = (typeof dashboardPanelKinds)[number];
export function changeDashboardPanelKind(panel: Panel, kind: DashboardPanelKind): Panel {
  const { plugin, display, links, queries } = panel.spec;
  if (kind === plugin.kind) return panel;
  const query = queries[0]?.spec.plugin.spec.query;
  const next = newDashboardPanel(kind, display.name, query?.context);
  next.spec.display = display;
  if (links) next.spec.links = links;
  const metric = query?.signal === 'metrics' && dashboardSignalMetricKinds.some(value => value === kind);
  const trace =
    query?.signal === 'traces' && query.queryKind === 'table' && ['TraceTable', 'ScatterChart'].includes(kind);
  if (metric || trace) next.spec.queries = structuredClone(queries);
  copyScalarSettings(plugin, next.spec.plugin);
  return next;
}

function isScalar(plugin: Plugin) {
  return plugin.kind === 'GaugeChart' || plugin.kind === 'StatChart';
}

function copyScalarSettings(source: Plugin, target: Plugin) {
  if (!isScalar(source) || !isScalar(target)) return;
  const { calculation, format, thresholds } = source.spec;
  target.spec.calculation = calculation;
  if (format) target.spec.format = format;
  if (!thresholds) return;
  target.spec.thresholds = thresholds;
  if (thresholds.mode !== 'percent') return;
  if (source.kind === 'GaugeChart') {
    // The gauge uses its axis maximum even when the threshold editor supplies a different one.
    target.spec.thresholds = { ...thresholds };
    if (source.spec.max === undefined) delete target.spec.thresholds.max;
    else target.spec.thresholds.max = source.spec.max;
  }
  if (target.kind === 'GaugeChart') {
    if (thresholds.max === undefined) delete target.spec.max;
    else target.spec.max = thresholds.max;
  }
}

export function newDashboardPanel(
  kind: Exclude<DashboardPanelKind, 'HertzBeatServiceMap' | 'Markdown'>,
  title: string,
  context?: PanelContext
): Panel & { spec: { queries: [Panel['spec']['queries'][number]] } };
export function newDashboardPanel(kind: DashboardPanelKind, title: string, context?: PanelContext): Panel;
export function newDashboardPanel(kind: DashboardPanelKind, title: string, context?: PanelContext): Panel {
  const queries: Panel['spec']['queries'] = [];
  if (kind !== 'Markdown' && kind !== 'HertzBeatServiceMap') {
    const [resource, plugin, signal, view] = dashboardPanelQueryPairs[kind];
    const scope = context ? { context: { ...context } } : {};
    let query: Panel['spec']['queries'][number]['spec']['plugin']['spec']['query'];
    if (view === 'gantt') query = { signal, queryKind: view, traceId: '' };
    else if (view === 'time-series') query = { signal, queryKind: view, metric: { name: '' }, ...scope };
    else query = { signal, queryKind: view, limit: 100, ...scope };
    queries.push({ kind: resource, spec: { plugin: { kind: plugin, spec: { version: 1, query } } } });
  }
  return { kind: 'Panel', spec: { display: { name: title }, plugin: newPanelPlugin(kind), queries } };
}

function newPanelPlugin(kind: DashboardPanelKind): Panel['spec']['plugin'] {
  if (kind === 'HertzBeatServiceMap') return { kind, spec: { version: 1, sourceKind: 'otlp-trace-call' } };
  if (kind === 'Markdown') return { kind, spec: { text: '' } };
  if (kind === 'BarChart') return { kind, spec: { calculation: 'last-number' } };
  if (kind === 'PieChart') return { kind, spec: { calculation: 'last-number', radius: 60 } };
  if (kind === 'StatChart') return { kind, spec: { calculation: 'last-number', format: { unit: 'decimal' } } };
  if (kind === 'GaugeChart')
    return { kind, spec: { calculation: 'last-number', format: { unit: 'decimal' }, max: 100 } };
  if (kind === 'Table') return { kind, spec: { density: 'compact' } };
  return { kind, spec: {} };
}

export function addEmptyDashboardPanel(
  document: HertzBeatDashboardDocument,
  id: string,
  title: string,
  group = 0
): HertzBeatDashboardDocument {
  const next = structuredClone(document);
  const panel = newDashboardPanel('LogsTable', title);
  const context = Object.fromEntries(
    next.spec.variables.map(variable => [variable.spec.name, '${' + variable.spec.name + '}'])
  );
  if (Object.keys(context).length) Object.assign(panel.spec.queries[0].spec.plugin.spec.query, { context });
  next.spec.panels[id] = panel;
  const items = dashboardGrids(next.spec.layouts)[group]!.items;
  items.push({
    x: 0,
    y: Math.max(0, ...items.map(item => item.y + item.height)),
    width: 24,
    height: 8,
    content: { $ref: '#/spec/panels/' + id }
  });
  return next;
}
