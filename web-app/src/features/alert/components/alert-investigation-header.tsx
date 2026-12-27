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
import { formatShortLocalTime, type SharedTimeValue } from '@/shared/time';

import type { AlertInvestigationSnapshot, CurrentAlertStatus } from '../model/alert-investigation-contract';
import {
  alertDescription,
  alertLifecycle,
  formatResolutionDuration,
  linkedMonitorName
} from '../model/alert-investigation-header';
import type { AlertInvestigationRoute } from '../model/alert-investigation-route';
import { AlertInvestigationCurrentStatus } from './alert-investigation-current-status';
import { AlertInvestigationWindow } from './alert-investigation-window';
import styles from './alert-investigation-header.module.css';

type ReadyRoute = Extract<AlertInvestigationRoute, { kind: 'ready' }>;

export function AlertInvestigationHeader({
  route,
  snapshot,
  current,
  onWindowChange,
  onBack,
  onRefresh,
  refreshing
}: {
  route: ReadyRoute;
  snapshot: AlertInvestigationSnapshot;
  current?: CurrentAlertStatus | undefined;
  onWindowChange?: SharedTimeValue['commitWindow'] | undefined;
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
      {current && (
        <AlertInvestigationCurrentStatus snapshot={snapshot} current={current} timeZone={route.window.timeZone} />
      )}
      <AlertTimes snapshot={snapshot} window={route.window} onWindowChange={onWindowChange} />
    </header>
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

function AlertTimes({
  snapshot,
  window,
  onWindowChange
}: {
  snapshot: AlertInvestigationSnapshot;
  window: ReadyRoute['window'];
  onWindowChange: SharedTimeValue['commitWindow'] | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { timeZone } = window;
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
      <AlertInvestigationWindow
        window={window}
        anchor={anchor}
        firing={snapshot.alert.status === 'firing'}
        onChange={onWindowChange}
      />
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
