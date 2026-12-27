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
import { changeKey, type ChangeContext, type ChangeIdentity } from '../model/service-changes';
import { useReleaseInspection } from '../controller/use-release-inspection';
import type { ServiceRuntimeSlot } from '../components/service-runtime-section';
import type { ChangeSlots } from '../model/change-slots';
import { useDeploymentEvidence } from '../controller/use-rollback-evidence';
import { DeploymentReview } from '../components/rollback-review';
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
  const inspection = useReleaseInspection(data, query, settings);
  const { rows, selected, version, diffUrl, restoreKey, inspectCommit } = inspection;
  const timeZone = query.timeZone ?? 'UTC';
  const review = useDeploymentEvidence(data, rows, selected);

  return (
    <div className={styles.workspace}>
      <div className={styles.heading}>
        <Flex align="center" wrap gap="small">
          <h3>{t(changeKey('selection'))}</h3>
          {restoreKey && (
            <Button size="small" onClick={() => select(restoreKey)}>
              {t(changeKey('restoreAtAlert'))}
            </Button>
          )}
        </Flex>
        <ChangeActions {...props} inspection={inspection} />
      </div>
      {read.isError && (
        <Alert
          showIcon
          type="warning"
          message={t(changeKey('settingsUnavailable'))}
          action={<Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>}
        />
      )}
      {!data.entityId && <p className={styles.hint}>{t(changeKey('registerHint'))}</p>}
      <ChangeSummary
        anchor={query.anchor}
        loadingSettings={read.isFetching}
        {...{ rows, selected, data, timeZone, settings, diffUrl }}
      />
      {insights.result.kind === 'ready' && (
        <ChangeImpact
          {...{ query, selected, select }}
          rows={data.truncated ? undefined : rows}
          findings={insights.result.data.findings}
        />
      )}
      {review && <DeploymentReview {...{ query, review, selected, select, settings, timeZone }} />}
      <ChangeTimeline
        {...{ start: data.start, end: data.end, trend: data.trend }}
        anchor={query.anchor}
        {...{ rows, selected, select, timeZone }}
      />
      <ChangeHistory {...{ query, rows, selected, select, settings }} truncated={data.truncated} />
      <ChangeEvidence
        key={`${inspection.inspectionId}:${inspectCommit ? 'logs' : query.insightSource}`}
        onDismiss={query.inspect && selected ? () => select(selected.key) : undefined}
        {...{ query, insights, MonitorEvidence, RuntimeMetrics, LogIssues, data, inspectCommit }}
        sourceFor={inspection.compared.sourceFor}
        selectedVersion={version}
      />
    </div>
  );
}

function verifiedSettings(read: ReturnType<typeof useDeliverySettings>) {
  return read.isError || read.isFetching ? undefined : read.data;
}

type ActionsProps = Props & { inspection: ReturnType<typeof useReleaseInspection> };

function lastEvent(data: ChangeContext) {
  return data.events[0] ?? data.previous ?? undefined;
}

function ChangeActions({ data, identity, query, inspection, CompareVersions, LogIssues }: ActionsProps) {
  const { selected, compared, inspect } = inspection;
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
          selectedEvent={selected?.event}
          lastEvent={lastEvent(data)}
        />
      ) : (
        <UnassignedServiceActions scope={{ ...identity, start, end }} query={query} />
      )}
      {LogIssues && inspect && <Button onClick={inspect}>{t(changeKey('inspectCommit'))}</Button>}
      {CompareVersions && (
        <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
          <CompareVersions
            {...scope}
            {...{ start, end, timeZone }}
            {...compared}
            selectedVersion={selected?.version ?? undefined}
            versions={data.versions.filter(item => item.signals.includes('traces')).map(item => item.version)}
            returnPath={buildServicesPath({ ...query, timeZone })}
          />
        </Suspense>
      )}
    </Flex>
  );
}
