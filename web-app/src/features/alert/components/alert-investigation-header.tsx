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

import { ArrowLeftOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Tag } from 'antd';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime, formatZonedTimeRange } from '@/shared/time';

import type { AlertInvestigationSnapshot, CurrentAlertStatus } from '../model/alert-investigation-contract';
import {
  alertDescription,
  alertLifecycle,
  formatResolutionDuration,
  linkedMonitorName
} from '../model/alert-investigation-header';
import type { AlertInvestigationRoute } from '../model/alert-investigation-route';
import styles from './alert-investigation-header.module.css';

type ReadyRoute = Extract<AlertInvestigationRoute, { kind: 'ready' }>;

export function AlertInvestigationHeader({
  route,
  snapshot,
  current,
  onBack,
  onRefresh,
  refreshing
}: {
  route: ReadyRoute;
  snapshot: AlertInvestigationSnapshot;
  current?: CurrentAlertStatus | undefined;
  onBack: () => void;
  onRefresh?: (() => void) | undefined;
  refreshing?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const status = snapshot.alert.status;
  const known = status && ['resolved', 'firing', 'acknowledged', 'pending', 'unknown'].includes(status);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <header className={styles.contextBand}>
      <div className={styles.title}>
        <h1 ref={heading} tabIndex={-1}>
          {snapshot.alert.name ?? t('alertInvestigation.unnamedAlert')}
        </h1>
        {!current && (
          <Tag color={status === 'firing' ? 'error' : status === 'resolved' ? 'success' : 'default'}>
            {known ? t('alert.status.' + status) : (status ?? t('alertInvestigation.notRecorded'))}
          </Tag>
        )}
        <Tag>{snapshot.alert.severity?.toUpperCase() ?? t('alertInvestigation.notRecorded')}</Tag>
      </div>
      <div className={styles.actions}>
        {onRefresh && (
          <Button
            type="text"
            icon={<ReloadOutlined />}
            loading={Boolean(refreshing)}
            onClick={onRefresh}
            aria-label={t('common.refresh')}
            title={t('common.refresh')}
          />
        )}
        <Button type="link" icon={<ArrowLeftOutlined aria-hidden />} onClick={onBack}>
          {t('alertInvestigation.actions.back')}
        </Button>
      </div>
      <AlertScope snapshot={snapshot} />
      {current && <CurrentStatus snapshot={snapshot} current={current} timeZone={route.window.timeZone} />}
      <AlertTimes snapshot={snapshot} window={route.window} />
    </header>
  );
}

function CurrentStatus({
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

function AlertScope({ snapshot }: { snapshot: AlertInvestigationSnapshot }) {
  const { t } = useTranslation();
  const { alert, identity } = snapshot;
  const description = alertDescription(alert);
  const { serviceName, monitorId, deploymentEnvironment } = identity.identity ?? {};
  const monitor = linkedMonitorName(monitorId, alert.labels);
  if (!description && !monitor && !serviceName) return null;
  return (
    <div className={styles.scope}>
      {description && <p>{description}</p>}
      {monitor && (
        <span>
          {t('alertInvestigation.focus.monitor')} <bdi>{monitor}</bdi>
        </span>
      )}
      {serviceName && (
        <span>
          {t('alertInvestigation.traces.service')} <bdi>{serviceName}</bdi>
        </span>
      )}
      {deploymentEnvironment && (
        <span>
          {t('alertInvestigation.environment')} <bdi>{deploymentEnvironment}</bdi>
        </span>
      )}
    </div>
  );
}

function AlertTimes({ snapshot, window }: { snapshot: AlertInvestigationSnapshot; window: ReadyRoute['window'] }) {
  const { t, i18n } = useTranslation();
  const { from, to, timeZone } = window;
  const { startedAt, anchor, resolvedAt } = alertLifecycle(snapshot);
  return (
    <dl className={styles.times}>
      {startedAt !== null && (
        <AlertTime label={t('alertInvestigation.startedAt')} timestamp={startedAt} timeZone={timeZone} />
      )}
      <AlertTime label={t('alertInvestigation.anchor')} timestamp={anchor} timeZone={timeZone} />
      {resolvedAt !== null && (
        <>
          <AlertTime label={t('alertInvestigation.resolvedAt')} timestamp={resolvedAt} timeZone={timeZone} />
          <div>
            <dt>{t('alertInvestigation.timeToResolve')}</dt>
            <dd>
              <time dateTime={`PT${(resolvedAt - anchor) / 1000}S`}>
                {formatResolutionDuration(resolvedAt - anchor, i18n.language)}
              </time>
            </dd>
          </div>
        </>
      )}
      <div className={styles.window}>
        <dt>{t('alertInvestigation.exactWindow')}</dt>
        <dd>{formatZonedTimeRange(from, to, { timeZone, date: true })}</dd>
      </div>
    </dl>
  );
}

function AlertTime({ label, timestamp, timeZone }: { label: string; timestamp: number; timeZone: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <time dateTime={new Date(timestamp).toISOString()}>
          {formatShortLocalTime(timestamp, { timeZone, date: true, milliseconds: timestamp % 1000 !== 0 })}
        </time>
      </dd>
    </div>
  );
}
