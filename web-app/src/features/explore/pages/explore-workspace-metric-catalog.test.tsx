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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Grid } from 'antd';
import type { TFunction } from 'i18next';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeMetricPlan, parseMetricPlan, type MetricPlan } from '@/platform/perses';
import { useMetricPlanEditor } from '../controller/use-metric-plan-editor';
import { draftFromQuery } from '../model/explore-submission-model';
import { WorkspaceMetricCatalog } from './explore-workspace-metric-catalog';

vi.mock('../controller/use-metric-governance', () => ({ useMetricPercentiles: () => undefined }));
vi.mock('../controller/use-metric-label-suggestions', () => ({
  useMetricLabelSuggestions: () => ({ state: 'ready', items: ['host', 'zone'], truncated: false })
}));
vi.mock('./metric-inventory', () => ({ MetricInventory: () => null }));

const t = ((key: string) => key) as TFunction;
type Props = ComponentProps<typeof WorkspaceMetricCatalog>;
const base: MetricPlan = {
  version: 1,
  queries: [
    { refId: 'a', metric: 'cpu', aggregation: 'avg', metricFilter: 'host="one"' },
    { refId: 'b', metric: 'memory', groupBy: 'zone', step: '60', alias: 'resident' }
  ],
  formulas: [{ id: 'f1', expression: 'a / b' }]
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(plan = base, declaredType = 'gauge') {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ md: true });
  const query = {
    signal: 'metrics' as const,
    timeRange: 'last-30m' as const,
    query: 'cpu',
    metricPlan: encodeMetricPlan(plan)
  };
  const updateField = vi.fn<Props['controller']['submission']['updateField']>();
  const submit = vi.fn();
  const controller = {
    query,
    submission: {
      draft: draftFromQuery(query),
      errors: {},
      updateField,
      submit,
      applyLogPatch: vi.fn(),
      resetDraft: vi.fn(),
      removeFilter: vi.fn(),
      removeFilters: vi.fn()
    }
  };
  const inventory: Props['inventory'] = {
    search: '',
    setSearch: vi.fn(),
    state: 'ready',
    retry: vi.fn(),
    nextPage: vi.fn(),
    data: {
      context: null,
      source: 'greptime-inventory',
      limit: 100,
      truncated: false,
      items: [
        {
          metricName: 'shop_measurement',
          family: 'other',
          metadata: {
            state: 'available',
            source: 'opentelemetry',
            quality: 'declared',
            originalName: null,
            declaredType,
            declaredUnit: null,
            temporality: null,
            description: null,
            sampleRole: 'unknown',
            sampleUnit: null
          }
        },
        { metricName: 'x'.repeat(257), family: null }
      ]
    }
  };
  function Subject() {
    const editor = useMetricPlanEditor(controller.submission, query);
    if (!editor || editor.invalid) throw new Error('Expected a parsed metric draft');
    return (
      <>
        {['a', 'b'].map(id => (
          <button type="button" key={id} onClick={() => editor.onActiveRefChange(id)}>
            {id}
          </button>
        ))}
        <WorkspaceMetricCatalog controller={controller} metricEditor={editor} inventory={inventory} t={t} />
      </>
    );
  }
  render(<Subject />);
  fireEvent.click(screen.getByRole('button', { name: 'b' }));
  return {
    updateField,
    submit,
    edited: () => {
      expect(updateField).toHaveBeenCalledOnce();
      const change = updateField.mock.calls[0]?.[0];
      if (change?.field !== 'metricPlan') throw new Error('Expected a metric plan change');
      expect(submit).not.toHaveBeenCalled();
      return parseMetricPlan(change.value);
    }
  };
}

it.each([
  { type: 'counter', previous: true, expected: undefined },
  { type: 'gauge', previous: undefined, expected: true },
  { type: 'gauge', previous: false, expected: false }
])('applies $type metadata from a catalog row with weighting $previous', ({ type, previous, expected }) => {
  const { edited } = setup(
    { ...base, queries: [base.queries[0]!, { ...base.queries[1]!, autoWeight: previous }] },
    type
  );
  fireEvent.click(screen.getByRole('button', { name: /shop_measurement/u }));
  const next = edited();
  expect(next.queries[0]).toEqual(base.queries[0]);
  expect(next.formulas).toEqual(base.formulas);
  expect(next.queries[1]).toMatchObject({ ...base.queries[1], metric: 'shop_measurement' });
  expect(next.queries[1]?.autoWeight).toBe(expected);
});

it('keeps the previous draft after an unencodable catalog choice and recovers on a valid selection', () => {
  const { updateField, edited } = setup();
  fireEvent.click(screen.getByText('x'.repeat(257)));
  expect(updateField).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('explore.metricComposition.tooLarge');
  fireEvent.click(screen.getByRole('button', { name: /shop_measurement/u }));
  expect(edited().queries[1]?.metric).toBe('shop_measurement');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
