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

import { createElement, useContext, useMemo } from 'react';
import { LogBucketIntervalContext, logBucketChartData } from '../runtime/log-analysis/log-bucket-grid';
import { LogBucketTimestamp } from '../runtime/log-analysis/log-bucket-timestamp';
import { PersesTooltipTimestampContext } from '../runtime/perses-tooltip-context';

import { dynamicImportPluginLoader } from '@perses-dev/plugin-system';
import { LogsTable } from '@perses-dev/logs-table-plugin/lib/index.js';
import { StatChart } from '@perses-dev/stat-chart-plugin/lib/index.js';
import { GaugeChart } from '@perses-dev/gauge-chart-plugin/lib/index.js';
import { Table } from '@perses-dev/table-plugin/lib/index.js';
import type { DynamicImportPlugin, PanelPlugin, PluginModuleResource } from '@perses-dev/plugin-system';
import { name as logName, version as logVersion, perses as logSpec } from '@perses-dev/logs-table-plugin/package.json';
import {
  name as statName,
  version as statVersion,
  perses as statSpec
} from '@perses-dev/stat-chart-plugin/package.json';
import {
  name as gaugeName,
  version as gaugeVersion,
  perses as gaugeSpec
} from '@perses-dev/gauge-chart-plugin/package.json';
import { name as tableName, version as tableVersion, perses as tableSpec } from '@perses-dev/table-plugin/package.json';
import {
  name as timeSeriesName,
  version as timeSeriesVersion,
  perses as timeSeriesSpec
} from '@perses-dev/timeseries-chart-plugin/package.json';
import {
  TimeSeriesChartPanel,
  createInitialTimeSeriesChartOptions,
  type TimeSeriesChartOptions,
  type TimeSeriesChartProps
} from '@perses-dev/timeseries-chart-plugin/lib/index.js';

import { name as barName, version as barVersion, perses as barSpec } from '@perses-dev/bar-chart-plugin/package.json';
import { name as pieName, version as pieVersion, perses as pieSpec } from '@perses-dev/pie-chart-plugin/package.json';
import {
  name as histogramName,
  version as histogramVersion,
  perses as histogramSpec
} from '@perses-dev/histogram-chart-plugin/package.json';
import {
  name as heatMapName,
  version as heatMapVersion,
  perses as heatMapSpec
} from '@perses-dev/heatmap-chart-plugin/package.json';
import {
  name as scatterName,
  version as scatterVersion,
  perses as scatterSpec
} from '@perses-dev/scatter-chart-plugin/package.json';
import {
  name as timeSeriesTableName,
  version as timeSeriesTableVersion,
  perses as timeSeriesTableSpec
} from '@perses-dev/timeseries-table-plugin/package.json';
import {
  name as markdownName,
  version as markdownVersion,
  perses as markdownSpec
} from '@perses-dev/markdown-plugin/package.json';
import {
  name as ganttName,
  version as ganttVersion,
  perses as ganttSpec
} from '@perses-dev/tracing-gantt-chart-plugin/package.json';
import { hasAnomalyEdge, withAnomalyBands } from '../runtime/metric-anomaly-chart';
import { hertzBeatSnapshotPluginModule } from './hertzbeat-snapshot-query';
import { hertzBeatSnapshotPlugin, withCompoundPluginKeys } from './perses-plugin-loader';

// This host renders evidence only; its Query form owns authoring and its panel header is hidden.
const timeSeriesRuntime: PanelPlugin<TimeSeriesChartOptions, TimeSeriesChartProps> = {
  PanelComponent: HostTimeSeriesChartPanel,
  supportedQueryTypes: ['TimeSeriesQuery'],
  createInitialOptions: createInitialTimeSeriesChartOptions
};

function HostTimeSeriesChartPanel(props: TimeSeriesChartProps) {
  const renderTimestamp = useContext(PersesTooltipTimestampContext);
  const interval = useContext(LogBucketIntervalContext);
  const queryResults = useMemo(
    () =>
      interval === undefined
        ? props.queryResults
        : props.queryResults.map(query =>
            query.data ? { ...query, data: logBucketChartData(query.data, interval) } : query
          ),
    [props.queryResults, interval]
  );
  const timestamp =
    interval === undefined
      ? renderTimestamp
      : (position: number) => {
          const start = Math.floor(position / interval) * interval;
          return renderTimestamp ? renderTimestamp(start) : createElement(LogBucketTimestamp, { start });
        };
  const hasBands = props.queryResults.some(query => query.data?.series.some(hasAnomalyEdge));
  return createElement(TimeSeriesChartPanel, {
    ...props,
    queryResults,
    ...(timestamp ? { renderTimestamp: timestamp } : {}),
    ...(hasBands && { transformOptions: withAnomalyBands })
  });
}

// JSON imports widen the plugin kind to string. Keep the package's complete Perses spec after narrowing it.
function isPanelSpec(spec: typeof timeSeriesSpec): spec is PluginModuleResource['spec'] {
  return spec.plugins.every(plugin => plugin.kind === 'Panel');
}

function panelPlugin(
  name: string,
  version: string,
  spec: typeof timeSeriesSpec,
  importPlugin: DynamicImportPlugin['importPlugin']
): DynamicImportPlugin {
  if (!isPanelSpec(spec)) throw new Error(`Expected panel plugins in ${name}`);
  return { resource: { kind: 'PluginModule', metadata: { name, version }, spec }, importPlugin };
}

export const hertzBeatPersesMultiSignalPluginLoader = withCompoundPluginKeys(
  dynamicImportPluginLoader([
    {
      resource: hertzBeatSnapshotPluginModule,
      importPlugin: () => Promise.resolve(hertzBeatSnapshotPlugin)
    },
    panelPlugin(timeSeriesName, timeSeriesVersion, timeSeriesSpec, () =>
      Promise.resolve({ TimeSeriesChart: timeSeriesRuntime })
    ),
    panelPlugin(logName, logVersion, logSpec, () => Promise.resolve({ LogsTable })),
    panelPlugin(statName, statVersion, statSpec, () => Promise.resolve({ StatChart })),
    panelPlugin(gaugeName, gaugeVersion, gaugeSpec, () => Promise.resolve({ GaugeChart })),
    panelPlugin(tableName, tableVersion, tableSpec, () => Promise.resolve({ Table })),
    panelPlugin(barName, barVersion, barSpec, () => import('@perses-dev/bar-chart-plugin/lib/BarChart.js')),
    panelPlugin(pieName, pieVersion, pieSpec, () => import('@perses-dev/pie-chart-plugin/lib/PieChart.js')),
    panelPlugin(
      histogramName,
      histogramVersion,
      histogramSpec,
      () => import('@perses-dev/histogram-chart-plugin/lib/HistogramChart.js')
    ),
    panelPlugin(
      heatMapName,
      heatMapVersion,
      heatMapSpec,
      () => import('@perses-dev/heatmap-chart-plugin/lib/HeatMapChart.js')
    ),
    panelPlugin(
      scatterName,
      scatterVersion,
      scatterSpec,
      () => import('@perses-dev/scatter-chart-plugin/lib/ScatterChart.js')
    ),
    panelPlugin(
      timeSeriesTableName,
      timeSeriesTableVersion,
      timeSeriesTableSpec,
      () => import('@perses-dev/timeseries-table-plugin/lib/TimeSeriesTable.js')
    ),
    panelPlugin(
      markdownName,
      markdownVersion,
      markdownSpec,
      () => import('@perses-dev/markdown-plugin/lib/Markdown.js')
    ),
    panelPlugin(
      ganttName,
      ganttVersion,
      ganttSpec,
      () => import('@perses-dev/tracing-gantt-chart-plugin/lib/TracingGanttChart.js')
    )
  ])
);
