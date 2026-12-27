/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { DownOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLinkClickHandler, useLocation } from 'react-router-dom';

import { formatShortLocalTime } from '@/shared/time';

import { linkedMonitorName } from '../model/alert-investigation-header';
import { buildAlertInvestigationPath } from '../model/alert-investigation-route';
import {
  alertGroupName,
  alertSeverities,
  type AlertGroup,
  type AlertRecord,
  type AlertSeverity,
  type AlertStatus
} from '../model/alert-model';
import { alertMonitorId } from '../model/alert-resource-handoff';
import { alertScopeValues } from '../model/alert-service-labels';
import styles from '../shared/alert-center.module.css';

export type AlertGroupExpansion = {
  expandedIds: number[];
  onExpand: (expanded: boolean, group: AlertGroup) => void;
};

export function AlertIdentityCell({ group, expansion }: { group: AlertGroup; expansion: AlertGroupExpansion }) {
  const { t } = useTranslation();
  const name = alertGroupName(group);
  const label = `${name} · ${t('alert.investigate')}`;
  const expanded = expansion.expandedIds.includes(group.id);
  const single = group.alerts.length === 1 ? group.alerts[0] : undefined;
  const summary = group.commonAnnotations?.summary || group.commonAnnotations?.description;
  const scope = alertScopeValues(group).slice(0, 3);
  return (
    <div className={styles.alertIdentity}>
      <div className={styles.alertTitle}>
        <strong className={styles.alertName}>{name}</strong>
        {group.alerts.length > 1 ? (
          <Button
            className={styles.diagnosticPrimary ?? ''}
            size="small"
            type="text"
            aria-label={`${label} (${group.alerts.length})`}
            aria-expanded={expanded}
            onClick={() => expansion.onExpand(!expanded, group)}
          >
            {t('alert.investigate')} ({group.alerts.length})
            <DownOutlined rotate={expanded ? 180 : 0} aria-hidden />
          </Button>
        ) : single ? (
          <AlertInvestigationLink alert={single} label={label} />
        ) : null}
      </div>
      {summary ? <span className={styles.alertSummary}>{summary}</span> : null}
      <AlertScope values={scope} alert={single} />
    </div>
  );
}

export function AlertScope({ values, alert }: { values: string[]; alert: AlertRecord | undefined }) {
  const { t } = useTranslation();
  const monitor = alert && linkedMonitorName(alertMonitorId(alert), alert.labels);
  const trigger = alert?.activeAt ?? alert?.startAt;
  const hasTrigger = trigger != null && trigger > 0;
  if (!values.length && !monitor && !hasTrigger) return null;
  return (
    <span className={styles.alertScope}>
      {monitor && (
        <span>
          {t('alert.linkedMonitor')} {monitor}
        </span>
      )}
      {values.map(value => (
        <span key={value}>{value}</span>
      ))}
      {hasTrigger && (
        <span>
          {t('alert.triggeredLocal')} <AlertLocalTime value={trigger} />
        </span>
      )}
    </span>
  );
}

export function AlertLocalTime({ value }: { value: number | null }) {
  if (value === null || value <= 0) return <>—</>;
  return (
    <time dateTime={new Date(value).toISOString()}>
      {formatShortLocalTime(value, { date: true, year: true, milliseconds: value % 1000 !== 0 })}
    </time>
  );
}

export function AlertInvestigationLink({ alert, label }: { alert: AlertRecord; label: string }) {
  const { t } = useTranslation();
  const { pathname, search, hash } = useLocation();
  const href = buildAlertInvestigationPath(
    alert,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    pathname + search + hash
  );
  const onClick = useLinkClickHandler(href ?? pathname);
  if (!href) return null;
  return (
    <Tooltip title={t('alert.investigateHint')} trigger={['hover', 'focus']}>
      <Button
        aria-label={label}
        className={styles.diagnosticPrimary ?? ''}
        href={href}
        onClick={onClick}
        icon={<SearchOutlined aria-hidden />}
        size="small"
        type="text"
      >
        {t('alert.investigate')}
      </Button>
    </Tooltip>
  );
}

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  const { t } = useTranslation();
  return (
    <span className={styles.statusBadge} data-alert-status={status}>
      {t(`alert.status.${status}`)}
    </span>
  );
}

export function AlertSeverityBadge({ severity }: { severity: string | undefined }) {
  const { t } = useTranslation();
  const normalized =
    severity && alertSeverities.includes(severity as Exclude<AlertSeverity, ''>) ? severity : 'unknown';
  const label = normalized === 'unknown' ? t('alert.status.unknown') : t(`alert.severity.${normalized}`);
  return (
    <span className={styles.severityBadge} data-alert-severity={normalized}>
      {label}
    </span>
  );
}

export function CompactAlertRow({
  group,
  expansion,
  children
}: {
  group: AlertGroup;
  expansion: AlertGroupExpansion;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.compactRow}>
      <div className={styles.compactState}>
        <AlertStatusBadge status={group.status} />
        <AlertSeverityBadge severity={group.commonLabels?.severity} />
        {children}
      </div>
      <AlertIdentityCell group={group} expansion={expansion} />
      <span className={styles.updatedCell}>
        {t('alert.updated')}{' '}
        <span title={group.gmtUpdate ? t('alert.serverTimeHint') : undefined}>{group.gmtUpdate ?? '—'}</span>
      </span>
    </div>
  );
}
