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
  if (!sample && !atAlert) return null;
  const trace = sample?.trace;
  return (
    <section className={styles.focus} aria-label={t('alertInvestigation.focus.title')}>
      {sample && (
        <div className={styles.sample}>
          <div className={styles.line}>
            <strong>{t('alertInvestigation.focus.nearest')}</strong>
            <Moment value={sample.timestamp} timeZone={timeZone} />
          </div>
          <div className={styles.line}>
            {sample.exception && <code>{sample.exception}</code>}
            {sample.http && <span>{sample.http}</span>}
            {sample.version && <span>{t('alertInvestigation.focus.version', { version: sample.version })}</span>}
          </div>
          <div className={styles.line}>
            <Button size="small" onClick={() => onOpenLog(sample.record)}>
              {t('alertInvestigation.focus.log')}
            </Button>
            {trace && (
              <Button size="small" onClick={() => onOpenTrace(trace)}>
                {t('alertInvestigation.focus.trace')}
              </Button>
            )}
          </div>
        </div>
      )}
      {atAlert && (
        <div className={styles.monitor}>
          <strong>{t('alertInvestigation.focus.monitor')}</strong>
          <Reading label={t('alertInvestigation.focus.atAlert')} event={atAlert} timeZone={timeZone} />
          {event && event.observedAt > atAlert.observedAt && (
            <Reading label={t('alertInvestigation.focus.last')} event={event} timeZone={timeZone} />
          )}
        </div>
      )}
    </section>
  );
}

function Reading({
  label,
  event,
  timeZone
}: {
  label: string;
  event: NonNullable<AlertInvestigationSnapshot['collection']['event']>;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const outcome = event.outcome.toLowerCase();
  const known = outcome === 'failure' || outcome === 'success';
  return (
    <div className={styles.line}>
      <span>{label}</span>
      <strong data-outcome={known ? outcome : undefined}>
        {known ? t('alertInvestigation.focus.' + outcome) : event.outcome}
      </strong>
      <Moment value={event.observedAt} timeZone={timeZone} />
      {event.metricSet && <code>{event.metricSet}</code>}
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
