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

import { useTranslation } from 'react-i18next';

import {
  InvestigationBlockState,
  InvestigationMetricPanels,
  InvestigationSection,
  investigationPrimitiveMessages,
  investigationUnixNanoToEpochMillis
} from '@/features/explore';
import { HertzBeatLogsTableResult } from '@/platform/perses';
import { logSeverityLabel } from '@/shared/log-severity';
import { formatShortLocalTime } from '@/shared/time';

import type { AlertInvestigationViewState } from '../model/alert-investigation-contract';
import styles from './alert-investigation-view.module.css';

type ReadyState = Extract<AlertInvestigationViewState, { kind: 'ready' }>;
const messageScope = {
  root: 'alertInvestigation',
  empty: 'states.empty',
  unavailable: 'states.unavailable'
};

export function AlertMetricsSection({ state, onOpen }: { state: ReadyState; onOpen?: (() => void) | undefined }) {
  const { t } = useTranslation();
  const { metrics } = state.snapshot;
  const panels = state.perses.metrics.flatMap(panel =>
    panel.outcome.state === 'ready' ? [{ ...panel, outcome: panel.outcome }] : []
  );
  return (
    <InvestigationSection
      title={t('alertInvestigation.sections.metrics')}
      action={panels.length > 0 ? onOpen : undefined}
      actionLabel={t('alertInvestigation.actions.openMetrics')}
      evidenceCurrent
    >
      {panels.length > 0 && <AnchorMarker state={state} />}
      {metrics.state === 'unavailable' && metrics.reason === 'query_strategy_unavailable' ? (
        <InvestigationBlockState state="unavailable" message={t('alertInvestigation.states.noMetricQuery')} />
      ) : (
        <InvestigationMetricPanels
          metricBlock={metrics}
          panels={panels}
          messages={investigationPrimitiveMessages(t, messageScope)}
        />
      )}
    </InvestigationSection>
  );
}

export function AlertLogsSection({
  state,
  onOpenLog
}: {
  state: ReadyState;
  onOpenLog: (record: ReadyState['snapshot']['logs']['records'][number]) => void;
}) {
  const { t } = useTranslation();
  const panel = state.perses.logs;
  const { records } = state.snapshot.logs;
  const { timeZone } = state.route.window;
  return (
    <InvestigationSection title={t('alertInvestigation.sections.logs')} evidenceCurrent>
      {state.snapshot.logs.state === 'ready' && panel?.outcome.state === 'ready' ? (
        <div className={styles.signalBody}>
          {state.snapshot.logs.truncated && (
            <div className={styles.sampleNote}>
              {t('alertInvestigation.sampledLogs', { size: state.snapshot.logs.records.length })}
            </div>
          )}
          <HertzBeatLogsTableResult
            preserveLogOrder
            title={t('alertInvestigation.sections.logs')}
            ariaLabel={t('alertInvestigation.logs.records')}
            messages={investigationPrimitiveMessages(t, messageScope)}
            logRowSelection={{
              ariaLabel: t('alertInvestigation.logs.records'),
              timeZone,
              controlsId: 'alert-log-detail',
              getAriaLabel: index => {
                const row = records[index];
                return row
                  ? [
                      t('alertInvestigation.actions.openLog'),
                      formatLogTime(row.timeUnixNano, timeZone, t),
                      row.logRecordUid
                    ].join(' · ')
                  : t('alertInvestigation.actions.openLog');
              },
              getSeverityLabel: index => logSeverityLabel(records[index] ?? {}),
              onSelect: index => {
                const record = records[index];
                if (record) onOpenLog(record);
              }
            }}
            logDisplay={{ timeZone, density: 'compact', wrap: false, showTime: true }}
            query={panel.query}
            outcome={panel.outcome}
          />
        </div>
      ) : (
        <SignalBlockState state={state.snapshot.logs.state} />
      )}
    </InvestigationSection>
  );
}

function AnchorMarker({ state }: { state: ReadyState }) {
  const { t } = useTranslation();
  const formatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: state.route.window.timeZone
  });
  return (
    <div className={styles.anchorMarker} data-alert-anchor="true">
      <span>{t('alertInvestigation.metrics.before')}</span>
      <strong>{`${t('alertInvestigation.metrics.anchor')} · ${formatter.format(state.snapshot.window.anchor)}`}</strong>
      <span>{t('alertInvestigation.metrics.after')}</span>
    </div>
  );
}

export function SignalBlockState({ state }: { state: 'ready' | 'empty' | 'unavailable' }) {
  const { t } = useTranslation();
  const normalized = state === 'empty' ? 'empty' : 'unavailable';
  return <InvestigationBlockState state={normalized} message={t(`alertInvestigation.states.${normalized}`)} />;
}

function formatLogTime(value: string, timeZone: string, t: (key: string) => string) {
  const millis = investigationUnixNanoToEpochMillis(value);
  return millis == null
    ? t('alertInvestigation.notRecorded')
    : formatShortLocalTime(millis, { timeZone, date: true, milliseconds: true });
}
