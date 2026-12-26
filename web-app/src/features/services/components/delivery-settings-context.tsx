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
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import type { DeliveryIdentity } from '../model/delivery-settings';
import styles from './delivery-settings.module.css';

type ContextProps = DeliveryIdentity & {
  entityId: string;
  monitors: { id: string; name: string }[];
  lastEvent?: { time: number; source: string; status: string } | undefined;
  timeZone: string;
};

export function DeliverySettingsContext(props: ContextProps) {
  const { t } = useTranslation();
  const { serviceName, serviceNamespace, environment, entityId, monitors, lastEvent, timeZone } = props;
  return (
    <section className={styles.section}>
      <dl className={styles.identity}>
        <dt>{t('services.service')}</dt>
        <dd>
          <strong>{serviceName}</strong>
        </dd>
        <dt>{t('services.namespace')}</dt>
        <dd>{serviceNamespace || '—'}</dd>
        <dt>{t('services.environment')}</dt>
        <dd>{environment || '—'}</dd>
        <dt>{t('services.deliverySettings.entityId')}</dt>
        <dd>{entityId}</dd>
        <dt>{t('services.deliverySettings.monitors')}</dt>
        <dd>
          {monitors.length ? (
            <ul className={styles.monitors}>
              {monitors.map(item => (
                <li key={item.id}>
                  <span>{item.name}</span> <span className={styles.hint}>#{item.id}</span>
                </li>
              ))}
            </ul>
          ) : (
            t('services.deliverySettings.noMonitors')
          )}
        </dd>
        <dt>{t('services.deliverySettings.lastEvent')}</dt>
        <dd>
          {lastEvent ? (
            <div className={styles.value}>
              <span>{formatShortLocalTime(lastEvent.time, { timeZone, date: true, year: true })}</span>
              <span>
                <span>{lastEvent.source}</span> ·{' '}
                {t('services.deliverySettings.status.' + lastEvent.status, { defaultValue: lastEvent.status })}
              </span>
            </div>
          ) : (
            t('services.deliverySettings.noEvent')
          )}
        </dd>
      </dl>
      <p className={styles.hint}>{t('services.deliverySettings.scope')}</p>
    </section>
  );
}

export function DeliveryEventExample({ example }: { example: string }) {
  const { t } = useTranslation();
  const field = useRef<HTMLTextAreaElement>(null);
  const [feedback, setFeedback] = useState<'copied' | 'copyFailed'>();
  async function copy() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(example);
      } else {
        field.current?.select();
        if (!document.execCommand('copy')) throw new Error();
      }
      setFeedback('copied');
    } catch {
      field.current?.select();
      setFeedback('copyFailed');
    }
  }
  return (
    <section className={styles.section}>
      <div className={styles.heading}>
        <h3>{t('services.deliverySettings.example')}</h3>
        <Button size="small" onClick={() => void copy()}>
          {t('services.deliverySettings.copy')}
        </Button>
      </div>
      <p className={styles.hint}>{t('services.deliverySettings.exampleHelp')}</p>
      <textarea
        className={styles.code}
        readOnly
        rows={9}
        ref={field}
        aria-label={t('services.deliverySettings.example')}
        value={example}
      />
      {feedback && <span role="status">{t('services.deliverySettings.' + feedback)}</span>}
    </section>
  );
}
