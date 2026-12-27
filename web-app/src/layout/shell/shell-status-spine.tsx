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

import type { TFunction } from 'i18next';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  useRuntimeStatusController,
  type RuntimeCollectorsStatus,
  type RuntimeStatusPresentation,
  type RuntimeStatusViewModel
} from '@/features/runtime-status';
import { settingsPaths } from '@/shared/settings/settings-routes';

import styles from './hertzbeat-shell-status.module.css';

export function ShellStatusBar() {
  const { t, i18n } = useTranslation();
  const runtime = useRuntimeStatusController();
  return <ShellStatusSpine locale={i18n.resolvedLanguage} runtime={runtime} t={t} />;
}

type StatusProps = {
  locale: string | undefined;
  runtime: RuntimeStatusViewModel;
  t: TFunction;
};

function summaryState(runtime: RuntimeStatusViewModel) {
  if (runtime.state !== 'ready') return runtime.state;
  const { server, storage, collectors } = runtime.snapshot;
  const states = [server.status, storage.status, collectors.status];
  if (states.every(state => state === 'available')) return 'available';
  if (states.includes('unavailable')) return 'unavailable';
  if (states.includes('degraded')) return 'degraded';
  return 'unknown';
}

function summaryText(state: ReturnType<typeof summaryState>, t: TFunction) {
  if (state === 'available') return t('shell.status.healthy');
  if (state === 'unavailable' || state === 'degraded') return t('shell.status.issue');
  if (state === 'request-failed') return t('shell.status.failed');
  return t(`shell.status.state.${state}`);
}

export function ShellStatusSpine(props: StatusProps) {
  const { runtime, t } = props;
  const state = summaryState(runtime);
  const label = t('shell.status.summary');
  const value = summaryText(state, t);
  const detailsId = useId();
  const { mode, setMode, trigger, panel } = useStatusDisclosure();
  return (
    <footer className={styles.statusBar} aria-label={label}>
      <div
        className={styles.statusAnchor}
        onMouseEnter={() => setMode(current => current ?? 'hover')}
        onMouseLeave={() => setMode(current => (current === 'hover' ? null : current))}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setMode(null);
        }}
      >
        <button
          ref={trigger}
          className={styles.statusSlot}
          data-status={state}
          type="button"
          aria-controls={mode ? detailsId : undefined}
          aria-expanded={mode !== null}
          aria-haspopup="dialog"
          aria-label={`${label}: ${value}`}
          onFocus={() => setMode(current => (current === 'active' ? current : 'focus'))}
          onClick={() => setMode(current => (current === 'active' ? null : 'active'))}
        >
          <span className={styles.statusDot} aria-hidden="true" />
          {value}
        </button>
        {mode && (
          <div
            ref={panel}
            className={styles.statusOverview}
            role="dialog"
            aria-label={label}
            tabIndex={-1}
            id={detailsId}
          >
            <StatusOverview {...props} onNavigate={() => setMode(null)} />
          </div>
        )}
      </div>
    </footer>
  );
}

function useStatusDisclosure() {
  const [mode, setMode] = useState<'hover' | 'focus' | 'active' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!mode) return;
    if (mode === 'active') panel.current?.focus({ preventScroll: true });
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (panel.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
      setMode(null);
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [mode]);
  return { mode, setMode, trigger, panel };
}

function StatusOverview({ runtime, t, locale, onNavigate }: StatusProps & { onNavigate: () => void }) {
  const { snapshot } = runtime;
  const slots = [
    { id: 'server', path: settingsPaths.system, status: snapshot?.server },
    { id: 'greptime', path: settingsPaths.deployment, status: snapshot?.storage },
    { id: 'collector', path: settingsPaths.collectors, status: snapshot?.collectors }
  ];
  return (
    <>
      {slots.map(slot => {
        const label = t(`shell.status.${slot.id}`);
        const state = runtime.state === 'loading' ? 'loading' : (slot.status?.status ?? 'unknown');
        const counts = slot.id === 'collector' ? snapshot?.collectors : undefined;
        const items = statusContextItems(slot.status, counts, locale, t);
        return (
          <div
            key={slot.id}
            className={styles.statusPopover}
            role="group"
            data-status={state}
            aria-label={t('shell.status.details', { label })}
          >
            <div className={styles.statusPopoverHeader}>
              <Link to={slot.path} title={t('shell.status.openManagement')} onClick={onNavigate}>
                {label}
              </Link>
              <span>{t(`shell.status.state.${state}`)}</span>
            </div>
            {items.length > 0 && (
              <ul className={styles.statusPopoverEvidence}>
                {items.map(item => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {runtime.state === 'request-failed' && <span>{t(`shell.status.request.${runtime.failure}`)}</span>}
      {snapshot && (
        <span>
          {snapshot.observedAt
            ? t('shell.status.currentStatusObservedAt', { time: formatObservedAt(snapshot.observedAt, locale) })
            : t('shell.status.notObserved')}
        </span>
      )}
    </>
  );
}

function statusContextItems(
  status: RuntimeStatusPresentation | undefined,
  counts: RuntimeCollectorsStatus | undefined,
  locale: string | undefined,
  t: TFunction
) {
  const reason = statusReasonContext(status, counts, t);
  const report = counts ? collectorReportContext(observedCollectorReportTime(counts), counts, locale, t) : null;
  return [reason, ...collectorCountsContexts(counts, t), report].filter((item): item is string => Boolean(item));
}

function statusReasonContext(
  status: RuntimeStatusPresentation | undefined,
  counts: RuntimeCollectorsStatus | undefined,
  t: TFunction
) {
  if (status?.errorCode === 'collector_status_unavailable') {
    const total = counts?.total;
    const online = counts?.online;
    if (typeof total === 'number' && typeof online === 'number' && total > online) {
      return t('shell.status.collectorOfflineCount', { count: total - online });
    }
  }
  if (status?.errorCode) return t(`shell.status.reason.${status.errorCode}`);
  return status?.status === 'unknown' ? t('shell.status.reason.unknown') : null;
}

function collectorReportContext(
  lastReportedAt: string | null | undefined,
  counts: RuntimeCollectorsStatus | undefined,
  locale: string | undefined,
  t: TFunction
) {
  if (lastReportedAt === undefined) return null;
  if (lastReportedAt === null && counts?.online !== null && counts?.online !== undefined && counts.online > 0)
    return null;
  if (lastReportedAt === null) return t('shell.status.collectorNotReported');
  return t('shell.status.collectorLastReportedAt', { time: formatObservedAt(lastReportedAt, locale) });
}

function observedCollectorReportTime(collectors: RuntimeCollectorsStatus) {
  if (collectors.status === 'available' || collectors.status === 'degraded') return collectors.lastReportedAt;
  return undefined;
}

function collectorCountsContexts(counts: RuntimeCollectorsStatus | undefined, t: TFunction) {
  if (!counts || counts.total === null || counts.online === null || counts.runtimeHealthy === null) return [];
  return [
    t('shell.status.collectorOnlineCount', { total: counts.total, online: counts.online }),
    t('shell.status.collectorRuntimeHealthyCount', { count: counts.runtimeHealthy })
  ];
}

function formatObservedAt(value: string, locale: string | undefined) {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(
    Date.parse(value)
  );
}
