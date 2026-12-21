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

import { useId, useState } from 'react';
import { Button, Checkbox, Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { METRIC_ALIAS_LIMIT, METRIC_TIME_SHIFT_OPTIONS, type MetricQueryRow } from '@/platform/perses';
import { METRIC_TEMPORAL_AGGREGATIONS } from '../model/explore-parity-filter-model';
import { MetricRollupFields } from './metric-row-rollup-fields';
import { MetricRowHints } from './metric-row-query-help';
import { metricAdvancedSummary } from './metric-query-summary';
import styles from './explore-metric-plan-editor.module.css';
import { MetricReferenceControl } from './metric-reference-control';
import type { MetricPlanEditorProps } from './explore-metric-plan-editor-props';

export function MetricRowAdvanced({
  row,
  update,
  referenceDialog
}: Pick<MetricPlanEditorProps, 'referenceDialog'> & RowFields) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId();
  const summary = metricAdvancedSummary(row, t);
  return (
    <>
      <Button
        type="text"
        className={styles.advancedToggle ?? ''}
        aria-label={t('explore.metricComposition.options', { ref: row.refId })}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(value => !value)}
      >
        {t('explore.metricComposition.modify')}
      </Button>
      {summary && (
        <p className={styles.advancedSummary} data-metric-advanced-summary title={summary}>
          {summary}
        </p>
      )}
      <div className={styles.advanced} hidden={!open} id={id}>
        <MetricAdvancedFields row={row} update={update} />
        {referenceDialog && <MetricReferenceControl row={row} update={update} dialog={referenceDialog} />}
        <MetricRowHints row={row} />
      </div>
    </>
  );
}

type RowFields = { row: MetricQueryRow; update: (patch: Partial<MetricQueryRow>) => void };

function MetricAdvancedFields({ row, update }: RowFields) {
  const { t } = useTranslation();
  return (
    <div className={styles.options}>
      <label>
        <span>{t('explore.metricComposition.legendAlias')}</span>
        <Input
          aria-label={t('explore.metricComposition.aliasFor', { ref: row.refId })}
          maxLength={METRIC_ALIAS_LIMIT}
          value={row.alias ?? ''}
          onChange={event => update({ alias: event.target.value || undefined })}
        />
      </label>
      <MetricTelemetryFields row={row} update={update} />
      <label>
        <span>{t('exploreMetric.temporalAggregation')}</span>
        <Select
          aria-label={`${row.refId} ${t('exploreMetric.temporalAggregation')}`}
          value={row.temporalAggregation ?? 'raw'}
          options={METRIC_TEMPORAL_AGGREGATIONS.map(value => ({
            value,
            label: t(`exploreMetric.temporalAggregationValues.${value}`)
          }))}
          onChange={temporalAggregation => update({ temporalAggregation })}
        />
      </label>
      <label>
        <span>{t('exploreMetric.step')}</span>
        <Input
          aria-label={`${row.refId} ${t('exploreMetric.step')}`}
          value={row.step ?? ''}
          onChange={event => update({ step: event.target.value })}
        />
      </label>
      <label>
        <span>{t('exploreMetric.timeShiftSeconds')}</span>
        <Select
          aria-label={`${row.refId} ${t('exploreMetric.timeShiftSeconds')}`}
          value={row.timeShiftSeconds ?? 0}
          options={[...METRIC_TIME_SHIFT_OPTIONS]}
          onChange={value => update({ timeShiftSeconds: value || undefined })}
        />
      </label>
      <MetricRollupFields row={row} update={update} />
    </div>
  );
}

function MetricTelemetryFields({ row, update }: RowFields) {
  const { t } = useTranslation();
  return (
    <>
      <label>
        <span>{t('explore.metricComposition.telemetrySource')}</span>
        <Select
          aria-label={row.refId + ' ' + t('explore.metricComposition.telemetrySource')}
          value={row.semantic_mode ?? 'native'}
          options={(['native', 'combined'] as const).map(value => ({
            value,
            label: t('explore.metricComposition.telemetryModes.' + value)
          }))}
          onChange={semantic_mode => update({ semantic_mode })}
        />
      </label>
      <div>
        <Checkbox
          disabled={row.semantic_mode === 'combined'}
          checked={row.semantic_mode !== 'combined' && row.autoWeight === true}
          onChange={event => update({ autoWeight: event.target.checked })}
        >
          {t('explore.metricComposition.autoWeight')}
        </Checkbox>
      </div>
    </>
  );
}
