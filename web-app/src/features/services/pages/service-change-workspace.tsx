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

import { Button, Flex, Alert } from 'antd';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { buildServicesPath, type ServicesQuery } from '@/shared/navigation/services-path';
import { useServiceInsights } from '../controller/use-service-insights';
import { useDeliverySettings } from '../controller/use-delivery-settings';
import { releases, selectRelease, type ChangeContext, type ChangeIdentity } from '../model/service-changes';
import { versionDiff } from '../model/delivery-links';
import type { ServiceRuntimeSlot } from '../components/service-runtime-section';
import type { ChangeSlots } from '../model/change-slots';
import { ChangeSummary } from '../components/change-summary';
import { ChangeImpact } from '../components/change-impact';
import { ChangeHistory } from '../components/change-history';
import { ChangeTimeline } from '../components/change-timeline';
import { ChangeEvidence } from '../components/change-evidence';
import { DeliverySettingsAction } from './delivery-settings';
import { UnassignedServiceActions } from './service-registration';
import styles from '../components/service-changes.module.css';

type Props = ChangeSlots &
  ServiceRuntimeSlot & {
    data: ChangeContext;
    identity: ChangeIdentity;
    query: ServicesQuery;
    select: (key: string) => void;
  };

export function ServiceChangeWorkspace(props: Props) {
  const { data, query, select, MonitorEvidence, RuntimeMetrics, LogIssues } = props;
  const { t } = useTranslation();
  const read = useDeliverySettings(data.workspaceId, data.entityId ?? undefined);
  const settings = verifiedSettings(read);
  const insights = useServiceInsights({ query }, data.workspaceId, false);
  const rows = releases(data);
  const selected = selectRelease(rows, query.anchor ?? data.end, query.deploymentEvent, data.truncated);
  const timeZone = query.timeZone ?? 'UTC';

  const diff = comparisonLink(data, rows, settings);
  return (
    <div className={styles.workspace}>
      <div className={styles.heading}>
        <h3>{t('services.changes.selection')}</h3>
        <ChangeActions {...props} selectedVersion={selected?.version ?? undefined} diff={diff} />
      </div>
      {read.isError && (
        <Alert
          showIcon
          type="warning"
          message={t('services.changes.settingsUnavailable')}
          action={<Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>}
        />
      )}
      {!data.entityId && <p className={styles.hint}>{t('services.changes.registerHint')}</p>}
      <ChangeSummary anchor={query.anchor} {...{ rows, selected, data, timeZone, settings }} />
      {insights.result.kind === 'ready' && (
        <ChangeImpact query={query} selected={selected} findings={insights.result.data.findings} />
      )}
      <ChangeTimeline
        start={data.start}
        end={data.end}
        anchor={query.anchor}
        trend={data.trend}
        {...{ rows, selected, select, timeZone }}
      />
      <ChangeHistory {...{ query, rows, selected, select, settings }} truncated={data.truncated} />
      <ChangeEvidence
        {...{ query, insights, MonitorEvidence, RuntimeMetrics, LogIssues, data }}
        selectedVersion={selected?.status === 'SUCCESS' ? (selected.version ?? undefined) : undefined}
      />
    </div>
  );
}

function verifiedSettings(read: ReturnType<typeof useDeliverySettings>) {
  return read.isError || read.isFetching ? undefined : read.data;
}

function comparisonLink(
  data: ChangeContext,
  rows: ReturnType<typeof releases>,
  settings: ReturnType<typeof verifiedSettings>
) {
  return (from: string, to: string) =>
    data.truncated || data.telemetry === 'unavailable'
      ? undefined
      : versionDiff(rows, settings, from, to, data.versions);
}

type ActionsProps = Props & {
  selectedVersion: string | undefined;
  diff: (from: string, to: string) => string | undefined;
};

function ChangeActions({ data, identity, query, selectedVersion, diff, CompareVersions }: ActionsProps) {
  const { start, end, workspaceId, entityId, monitors } = data;
  const { t } = useTranslation();
  const scope = {
    serviceName: identity.serviceName,
    serviceNamespace: identity.serviceNamespace ?? undefined,
    environment: identity.environment ?? undefined
  };
  const timeZone = query.timeZone ?? 'UTC';
  return (
    <Flex gap="small" wrap>
      {entityId ? (
        <DeliverySettingsAction
          {...scope}
          {...{ workspaceId, entityId, timeZone, monitors }}
          lastEvent={data.events[0] ?? data.previous ?? undefined}
        />
      ) : (
        <UnassignedServiceActions scope={{ ...identity, start, end }} query={query} />
      )}
      {CompareVersions && (
        <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
          <CompareVersions
            {...scope}
            {...{ start, end, timeZone, selectedVersion, diff }}
            versions={data.versions.filter(item => item.signals.includes('traces')).map(item => item.version)}
            returnPath={buildServicesPath({ ...query, timeZone })}
          />
        </Suspense>
      )}
    </Flex>
  );
}
