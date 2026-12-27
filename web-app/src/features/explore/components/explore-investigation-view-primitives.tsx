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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';

import type { InvestigationTimeWindow } from '@/shared/query-context';
import { formatZonedTimeRange } from '@/shared/time';

import type { InvestigationBlock, InvestigationEvidenceState } from '../model/explore-investigation-contract';
import styles from './explore-investigation-view.module.css';

export function InvestigationContextBand({
  window,
  backToAlert,
  onBack,
  onRefresh
}: {
  window: InvestigationTimeWindow;
  backToAlert?: boolean | undefined;
  onBack: () => void;
  onRefresh: () => void;
}) {
  const { t } = useInvestigationTranslation();
  return (
    <header className={styles.contextBand} data-investigation-context>
      <div>
        <strong>{t('exploreInvestigation.title')}</strong>
        <span>{t('exploreInvestigation.exactWindow')}</span>
        <time>{formatZonedTimeRange(window.from, window.to, { timeZone: window.timeZone, date: true })}</time>
      </div>
      <div className={styles.contextActions}>
        <Button onClick={onBack}>
          {t(backToAlert ? 'exploreInvestigation.actions.backToAlert' : 'exploreInvestigation.actions.backToResults')}
        </Button>
        <Button onClick={onRefresh}>{t('common.refresh')}</Button>
      </div>
    </header>
  );
}

export function InvestigationAvailability({
  states,
  trace = false
}: {
  states: Record<'logs' | 'traces' | 'metrics' | 'topology', InvestigationEvidenceState>;
  trace?: boolean;
}) {
  const { t } = useInvestigationTranslation();
  return (
    <section
      className={styles.availability}
      data-trace-availability={trace || undefined}
      aria-label={t('exploreInvestigation.availability')}
    >
      {Object.entries(states).map(([signal, state]) => {
        const label = t(
          !trace && signal === 'logs' ? 'explore.signals.logs' : 'exploreInvestigation.sections.' + signal
        );
        const explanation = t('exploreInvestigation.states.' + (state === 'ready' ? 'available' : state));
        return (
          <span key={signal} data-state={state} title={explanation} aria-label={`${label}: ${explanation}`}>
            {label}: {t('exploreInvestigation.trace.availabilityStates.' + state)}
          </span>
        );
      })}
      {trace && (states.traces !== 'ready' || states.logs !== 'ready') && (
        <p role="note">{t('exploreInvestigation.trace.correlationGap')}</p>
      )}
    </section>
  );
}

export function InvestigationSection({
  title,
  action,
  actionLabel,
  evidenceCurrent,
  children
}: {
  title: string;
  action?: (() => void) | undefined;
  actionLabel?: string | undefined;
  evidenceCurrent: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={styles.signalSection} data-investigation-section aria-label={title}>
      <header className={styles.sectionHeader}>
        <h2>{title}</h2>
        {action && actionLabel ? (
          <Button disabled={!evidenceCurrent} onClick={action}>
            {actionLabel}
          </Button>
        ) : null}
      </header>
      {children}
    </section>
  );
}

export function InvestigationBlockState({
  state,
  noTraceContext,
  reason,
  message
}: {
  state: 'empty' | 'unavailable';
  reason?: InvestigationBlock['reason'] | undefined;
  noTraceContext?: boolean;
  message?: string | undefined;
}) {
  const { t } = useInvestigationTranslation();
  return (
    <div className={styles.compactState} data-state={state}>
      {message ??
        t(
          noTraceContext
            ? 'exploreInvestigation.states.noTraceContext'
            : reason && reason !== 'observed'
              ? `exploreInvestigation.reasons.${reason}`
              : `exploreInvestigation.states.${state}`
        )}
    </div>
  );
}

function useInvestigationTranslation() {
  // Kept local so the presentation primitives stay independent of controller ownership.
  return useTranslation();
}
