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
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { SharedTimeValue } from '@/shared/time';
import { LineTabs } from '@/shared/line-tabs';

import type {
  AlertInvestigationTraceSummary,
  CurrentAlertStatus,
  AlertInvestigationViewState
} from '../model/alert-investigation-contract';
import { AlertCollectionSection, AlertTopologySection } from './alert-investigation-context-evidence';
import { AlertInvestigationFocus } from './alert-investigation-focus';
import { AlertInvestigationHeader } from './alert-investigation-header';
import { AlertLogsSection, AlertMetricsSection } from './alert-investigation-signal-runtime';
import { AlertTracesSection } from './alert-investigation-traces';
import styles from './alert-investigation-view.module.css';

type ReadyState = Extract<AlertInvestigationViewState, { kind: 'ready' }>;
type LogRecord = ReadyState['snapshot']['logs']['records'][number];

type Props = {
  state: ReadyState;
  current?: CurrentAlertStatus | undefined;
  onWindowChange?: SharedTimeValue['commitWindow'] | undefined;
  onBack: () => void;
  onRefresh?: (() => void) | undefined;
  refreshing?: boolean | undefined;
  changeEvidence?: ReactNode;
  onOpenChanges?: (() => void) | undefined;
  onOpenMetric?: (() => void) | undefined;
  onOpenLog: (record: LogRecord) => void;
  onOpenTrace: (trace: AlertInvestigationTraceSummary) => void;
  onOpenTopology?: (() => void) | undefined;
};

const signals = ['logs', 'traces', 'collection', 'metrics', 'topology'] as const;
type Signal = (typeof signals)[number];

export function AlertInvestigationView(props: Props) {
  const { state, onBack, onRefresh, refreshing, onOpenChanges, changeEvidence, onOpenLog, onOpenTrace } = props;
  const { route, snapshot } = state;
  const { t } = useTranslation();
  const panelId = useId();
  const [tab, setTab] = useState<Signal>();
  const activeKey = tab ?? signals.find(key => snapshot[key].state === 'ready') ?? 'logs';
  return (
    <section className={styles.workspace} data-alert-investigation="true" aria-label={t('alertInvestigation.title')}>
      <AlertInvestigationHeader
        onWindowChange={props.onWindowChange}
        current={props.current}
        {...{ route, snapshot, onBack, onRefresh, refreshing }}
      />
      <AlertInvestigationFocus snapshot={snapshot} timeZone={route.window.timeZone} {...{ onOpenLog, onOpenTrace }} />
      {onOpenChanges && (
        <section className={styles.changes} aria-label={t('services.changes.title')}>
          <div className={styles.heading}>
            <h2>{t('services.changes.title')}</h2>
            <Button type="link" size="small" onClick={onOpenChanges}>
              {t('services.openChanges')}
            </Button>
          </div>
          {changeEvidence}
        </section>
      )}
      <div className={styles.signals}>
        <LineTabs
          className={styles.tabs}
          label={t('alertInvestigation.availability')}
          panelId={panelId}
          tabs={signals}
          selected={activeKey}
          onChange={setTab}
        >
          {name => <SignalLabel snapshot={snapshot} name={name} />}
        </LineTabs>
        <div role="tabpanel" id={panelId} aria-labelledby={panelId + '-' + activeKey} tabIndex={0}>
          {signalPanel(activeKey, props)}
        </div>
      </div>
    </section>
  );
}

function signalPanel(name: Signal, { state, onOpenTrace, onOpenMetric, onOpenTopology, onOpenLog }: Props) {
  switch (name) {
    case 'logs':
      return <AlertLogsSection state={state} onOpenLog={onOpenLog} />;
    case 'traces':
      return <AlertTracesSection state={state} onOpen={onOpenTrace} />;
    case 'metrics':
      return <AlertMetricsSection state={state} onOpen={onOpenMetric} />;
    case 'collection':
      return <AlertCollectionSection state={state} />;
    case 'topology':
      return <AlertTopologySection state={state} onOpen={onOpenTopology} />;
  }
}

function SignalLabel({ snapshot, name }: { snapshot: ReadyState['snapshot']; name: Signal }) {
  const { t } = useTranslation();
  const block = snapshot[name];
  const count =
    name === 'logs' ? snapshot.logs.records.length : name === 'traces' ? snapshot.traces.traces.length : undefined;
  const detail =
    block.state === 'unavailable'
      ? t('alertInvestigation.states.unavailable')
      : block.state === 'empty'
        ? '0'
        : count !== undefined && String(count) + ('truncated' in block && block.truncated ? '+' : '');
  return (
    <span className={styles.tab}>
      {t('alertInvestigation.sections.' + name)}
      {detail && <small>{detail}</small>}
    </span>
  );
}
