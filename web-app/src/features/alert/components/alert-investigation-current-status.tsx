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
import { formatShortLocalTime } from '@/shared/time';
import type { AlertInvestigationSnapshot, CurrentAlertStatus } from '../model/alert-investigation-contract';
import { formatResolutionDuration } from '../model/alert-investigation-header';
import styles from './alert-investigation-header.module.css';

export function AlertInvestigationCurrentStatus({
  snapshot,
  current,
  timeZone
}: {
  snapshot: AlertInvestigationSnapshot;
  current: CurrentAlertStatus;
  timeZone: string;
}) {
  const { t, i18n } = useTranslation();
  const { checkedAt, failed, collection } = current;
  const status = snapshot.alert.status;
  const elapsed = checkedAt - snapshot.window.anchor;
  const unit = elapsed < 60_000 ? 1_000 : 60_000;
  return (
    <section
      className={styles.current}
      data-firing={!failed && status === 'firing'}
      aria-label={t('alertInvestigation.current.title')}
    >
      <div>
        <strong role="status">{failed ? t('alertInvestigation.current.failed') : t('alert.status.' + status)}</strong>
        {!failed && status === 'firing' && elapsed >= 0 && (
          <span>
            {t('alertInvestigation.current.duration')}{' '}
            {formatResolutionDuration(elapsed - (elapsed % unit), i18n.language)}
          </span>
        )}
      </div>
      {collection && (
        <div>
          <span>{t('alertInvestigation.current.latest')}</span>
          {typeof collection === 'string' ? (
            t(collection === 'empty' ? 'alertInvestigation.current.empty' : 'alertInvestigation.states.unavailable')
          ) : (
            <>
              <strong data-outcome={collection.outcome}>
                {t('monitorSignals.collection.outcomes.' + collection.outcome.toLowerCase())}
              </strong>
              <time dateTime={new Date(collection.observedAt).toISOString()}>
                {formatShortLocalTime(collection.observedAt, { timeZone, date: true })}
              </time>
            </>
          )}
        </div>
      )}
      <div>
        {failed
          ? t('alertInvestigation.current.lastKnown') + ' ' + t('alert.status.' + status)
          : t('alertInvestigation.current.updated')}
        <time dateTime={new Date(checkedAt).toISOString()}>
          {formatShortLocalTime(checkedAt, { timeZone, date: failed })}
        </time>
      </div>
    </section>
  );
}
