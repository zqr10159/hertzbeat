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
import { expect, it } from 'vitest';
import { presentDashboardQueryChart } from './dashboard-query-chart';

function row(value: number, unit?: string) {
  return {
    data: {
      stepMs: 500,
      series: [{ name: 'latency', labels: { rack: 'west' }, values: [[10, value] as [number, number]] }]
    },
    units: [unit]
  };
}

it('keeps separate query frames, their order and options on one fixed graph scale', () => {
  const inputs = [row(-1250, 'ms'), { data: { series: [] }, units: [] }, row(2500, 'milliseconds')];
  const options = {
    yAxis: { format: { unit: 'seconds' }, min: -1500 },
    querySettings: [{ queryIndex: 2, format: { unit: 'minutes' }, colorMode: 'fixed', colorValue: 'red' }]
  };
  const result = presentDashboardQueryChart(inputs, options, {
    displayUnit: 's',
    max: 3000,
    display: 'bar',
    legend: true
  })!;
  expect(result.samples.map(query => query.series.map(s => s.values))).toEqual([[[[10, -1.25]]], [], [[[10, 2.5]]]]);
  expect(result.samples[0]).toMatchObject({ stepMs: 500, series: [{ formattedName: 'latency (s)' }] });
  expect(result.options).toMatchObject({
    yAxis: { min: -1.5, max: 3, label: 's' },
    visual: { display: 'bar' },
    legend: { position: 'bottom' },
    querySettings: [{ queryIndex: 2, colorMode: 'fixed', colorValue: 'red' }]
  });
  expect(result.options).not.toHaveProperty('querySettings.0.format');
  expect(options.querySettings[0]?.format.unit).toBe('minutes');
  expect(inputs[0]?.data.series[0]?.values[0]).toEqual([10, -1250]);
});

it('rejects unknown and different source scales across separate queries and preserves reported values', () => {
  expect(presentDashboardQueryChart([row(1, 's'), row(2, 'ms')], {}, { displayUnit: 's' })).toBeNull();
  expect(presentDashboardQueryChart([row(1, 'By'), row(2)], {}, { displayUnit: 'KiB' })).toBeNull();
  const reported = presentDashboardQueryChart([row(1, '{item}'), row(2)], {}, { displayUnit: 'source' })!;
  expect(reported.samples[0]?.series[0]).toMatchObject({ formattedName: 'latency ({item})', values: [[10, 1]] });
  expect(reported.samples[1]?.series[0]).not.toHaveProperty('formattedName');
});
