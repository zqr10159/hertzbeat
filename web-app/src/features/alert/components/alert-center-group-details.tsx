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

import {
  ApartmentOutlined,
  ClusterOutlined,
  DesktopOutlined,
  FileTextOutlined,
  LineChartOutlined,
  RobotOutlined,
  RightOutlined
} from '@ant-design/icons';
import { Button, Collapse, Descriptions, Divider, Space, Tag, Tooltip, Typography } from 'antd';
import type { CollapseProps } from 'antd';
import { useTranslation } from 'react-i18next';

import { buildAgentWorkspacePath } from '@/features/ai-workspace';

import styles from '../shared/alert-center.module.css';
import { alertResourceHandoffs, type AlertResourceHandoff } from '../model/alert-resource-handoff';
import { alertTelemetryHandoffs, type AlertTelemetryHandoff } from '../model/alert-telemetry-handoff';
import { alertScopeValues } from '../model/alert-service-labels';
import { AlertInvestigationLink, AlertLocalTime, AlertScope, AlertStatusBadge } from './alert-center-identity';
import type { AlertRecord } from '../model/alert-model';

type AlertCenterGroupDetailsProps = {
  alerts: AlertRecord[];
};

export function AlertCenterGroupDetails({ alerts }: AlertCenterGroupDetailsProps) {
  const { t } = useTranslation();
  const [single] = alerts;
  if (alerts.length === 1 && single) {
    return (
      <div className={styles.singleRecord}>
        <AlertRecordHeader alert={single} multiple={false} />
        <AlertRecordEvidence alert={single} t={t} />
      </div>
    );
  }
  return <Collapse ghost size="small" items={alerts.map(alert => buildAlertItem(alert, t))} />;
}

function buildAlertItem(alert: AlertRecord, t: Translate): NonNullable<CollapseProps['items']>[number] {
  return {
    key: alert.id,
    collapsible: 'header',
    showArrow: false,
    label: <AlertRecordHeader alert={alert} multiple />,
    extra: (
      <Space>
        <AlertInvestigationLink
          alert={alert}
          label={`${t('alert.investigate')}: ${alert.labels?.alertname ?? ''} #${alert.id}`}
        />
        <AlertStatusBadge status={alert.status} />
      </Space>
    ),
    children: <AlertRecordEvidence alert={alert} t={t} />
  };
}

function AlertRecordHeader({ alert, multiple }: { alert: AlertRecord; multiple: boolean }) {
  return (
    <div className={styles.alertRecordHeader}>
      {multiple && <RightOutlined className={styles.expandIcon} aria-hidden />}
      <Typography.Text strong>{alert.labels?.alertname ?? `#${alert.id}`}</Typography.Text>
      {multiple && (
        <span className={styles.firingIdentity}>
          <span>#{alert.id}</span>
          <AlertScope values={alertScopeValues({ commonLabels: alert.labels, groupLabels: null })} alert={alert} />
        </span>
      )}
      <Typography.Text type="secondary">{alert.content ?? '—'}</Typography.Text>
      {!multiple && <AlertStatusBadge status={alert.status} />}
    </div>
  );
}

type EvidenceProps = { alert: AlertRecord; t: Translate };

function AlertRecordEvidence({ alert, t }: EvidenceProps) {
  const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  return (
    <div className={styles.alertRecordEvidence}>
      <AlertDiagnosticActions alert={alert} returnTo={returnTo} t={t} />
      <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
        <Descriptions.Item label={t('alert.details.triggerTimes')}>{alert.triggerTimes ?? '—'}</Descriptions.Item>
        <Descriptions.Item label={t('alert.details.startAt')}>
          <AlertLocalTime value={alert.startAt} />
        </Descriptions.Item>
        <Descriptions.Item label={t('alert.details.activeAt')}>
          <AlertLocalTime value={alert.activeAt} />
        </Descriptions.Item>
        <Descriptions.Item label={t('alert.details.endAt')}>
          <AlertLocalTime value={alert.endAt} />
        </Descriptions.Item>
      </Descriptions>
      <EvidenceMap title={t('alert.details.labels')} values={alert.labels} tags />
      <EvidenceMap title={t('alert.details.annotations')} values={alert.annotations} />
    </div>
  );
}

function AlertDiagnosticActions({ alert, returnTo, t }: EvidenceProps & { returnTo: string }) {
  const resourceHandoffs = alertResourceHandoffs(alert, returnTo);
  const telemetryHandoffs = alertTelemetryHandoffs(alert);
  return (
    <div className={styles.diagnosticActions} role="group" aria-label={t('alert.diagnosticActions')}>
      <Button
        className={styles.diagnosticSecondary ?? ''}
        href={buildAgentWorkspacePath({ alertId: alert.id, alertType: 'single' }, returnTo)}
        icon={<RobotOutlined aria-hidden="true" />}
        size="small"
        type="text"
      >
        {t('alert.askAi')}
      </Button>
      {resourceHandoffs.length + telemetryHandoffs.length > 0 ? (
        <Divider className={styles.diagnosticDivider ?? ''} type="vertical" />
      ) : null}
      {resourceHandoffs.map(handoff => (
        <ResourceHandoffButton handoff={handoff} key={handoff.resource} t={t} />
      ))}
      {telemetryHandoffs.map(handoff => (
        <TelemetryHandoffButton handoff={handoff} key={handoff.signal} t={t} />
      ))}
    </div>
  );
}

function ResourceHandoffButton({ handoff, t }: { handoff: AlertResourceHandoff; t: Translate }) {
  const button = (
    <Button
      className={styles.diagnosticSecondary ?? ''}
      href={handoff.path}
      icon={resourceIcon(handoff.resource)}
      size="small"
      type="text"
    >
      {t(handoff.resource === 'monitor' ? 'alert.openMonitor' : 'alert.openEntity')}
    </Button>
  );
  if (handoff.resource !== 'monitor') return button;
  return (
    <Tooltip title={t('alert.openMonitorHint')} trigger={['hover', 'focus']}>
      {button}
    </Tooltip>
  );
}

function TelemetryHandoffButton({ handoff, t }: { handoff: AlertTelemetryHandoff; t: Translate }) {
  return (
    <Button
      className={styles.diagnosticSecondary ?? ''}
      href={handoff.path}
      icon={telemetryIcon(handoff.signal)}
      size="small"
      type="text"
    >
      {t(`explore.signals.${handoff.signal}`)}
    </Button>
  );
}

type Translate = (key: string) => string;

function resourceIcon(resource: AlertResourceHandoff['resource']) {
  return resource === 'monitor' ? <DesktopOutlined aria-hidden="true" /> : <ClusterOutlined aria-hidden="true" />;
}

function telemetryIcon(signal: AlertTelemetryHandoff['signal']) {
  if (signal === 'metrics') return <LineChartOutlined aria-hidden="true" />;
  if (signal === 'logs') return <FileTextOutlined aria-hidden="true" />;
  return <ApartmentOutlined aria-hidden="true" />;
}

function EvidenceMap({
  title,
  values,
  tags = false
}: {
  title: string;
  values: Record<string, string> | null;
  tags?: boolean;
}) {
  if (!values || Object.keys(values).length === 0) return null;
  return (
    <div className={styles.alertRecordMap}>
      <Typography.Text type="secondary">{title}</Typography.Text>
      <Space size={[4, 4]} wrap>
        {Object.entries(values).map(([key, value]) =>
          tags ? (
            <Tag key={key}>
              {key}={value}
            </Tag>
          ) : (
            <span key={key}>
              <Typography.Text strong>{key}: </Typography.Text>
              <Typography.Text>{value}</Typography.Text>
            </span>
          )
        )}
      </Space>
    </div>
  );
}
