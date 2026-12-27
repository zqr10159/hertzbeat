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
import { formatShortLocalTime } from '@/shared/time';
import { alertErrorSample } from '../model/alert-error-sample';
import type {
  AlertInvestigationLogRecord,
  AlertInvestigationSnapshot,
  AlertInvestigationTraceSummary
} from '../model/alert-investigation-contract';
import styles from './alert-investigation-focus.module.css';

type Props = {
  snapshot: AlertInvestigationSnapshot;
  timeZone: string;
  onOpenLog: (record: AlertInvestigationLogRecord) => void;
  onOpenTrace: (trace: AlertInvestigationTraceSummary) => void;
};

export function AlertInvestigationFocus({ snapshot, timeZone, onOpenLog, onOpenTrace }: Props) {
  const { t } = useTranslation();
  const sample = alertErrorSample(snapshot);
  const { atAlert, event } = snapshot.collection;
  if (!sample && !atAlert && !event) return null;
  return (
    <section className={styles.focus} aria-label={t('alertInvestigation.focus.title')}>
      {atAlert && <Reading event={atAlert} timeZone={timeZone} atTrigger />}
      {event && (!atAlert || (event.observedAt > atAlert.observedAt && event.outcome !== atAlert.outcome)) && (
        <Reading event={event} timeZone={timeZone} />
      )}
      {sample && <ErrorRow {...{ sample, timeZone, onOpenLog, onOpenTrace }} />}
    </section>
  );
}

function ErrorRow({
  sample,
  timeZone,
  onOpenLog,
  onOpenTrace
}: Omit<Props, 'snapshot'> & {
  sample: NonNullable<ReturnType<typeof alertErrorSample>>;
}) {
  const { t } = useTranslation();
  const { trace } = sample;
  return (
    <div className={styles.row}>
      <span className={styles.label}>{t('alertInvestigation.focus.nearest')}</span>
      <div className={styles.facts}>
        <strong data-outcome="FAILURE">{sample.severity}</strong>
        {sample.http && <span>{sample.http}</span>}
        {sample.exception && <code>{sample.exception}</code>}
        {sample.version && <span>{t('alertInvestigation.focus.version', { version: sample.version })}</span>}
        <Moment value={sample.timestamp} timeZone={timeZone} />
      </div>
      <div className={styles.actions}>
        <Button type="link" size="small" onClick={() => onOpenLog(sample.record)}>
          {t('alertInvestigation.focus.log')}
        </Button>
        {trace && (
          <Button type="link" size="small" onClick={() => onOpenTrace(trace)}>
            {t('alertInvestigation.focus.trace')}
          </Button>
        )}
      </div>
    </div>
  );
}

function Reading({
  event,
  timeZone,
  atTrigger
}: {
  event: NonNullable<AlertInvestigationSnapshot['collection']['event']>;
  timeZone: string;
  atTrigger?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.row}>
      <span className={styles.label}>
        {t(atTrigger ? 'alertInvestigation.focus.atAlert' : 'alertInvestigation.focus.last')}
      </span>
      <div className={styles.facts}>
        <strong data-outcome={event.outcome}>
          {t(event.outcome === 'FAILURE' ? 'alertInvestigation.focus.failure' : 'alertInvestigation.focus.success')}
        </strong>
        {event.metricSet && <code>{event.metricSet}</code>}
        {event.durationMillis >= 0 && <span>{event.durationMillis} ms</span>}
        <Moment value={event.observedAt} timeZone={timeZone} />
      </div>
    </div>
  );
}

function Moment({ value, timeZone }: { value: number; timeZone: string }) {
  return (
    <time dateTime={new Date(value).toISOString()}>
      {formatShortLocalTime(value, { date: true, milliseconds: true, timeZone })}
    </time>
  );
}
