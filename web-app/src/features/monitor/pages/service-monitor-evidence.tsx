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

import { Flex, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import { ServiceEvidenceLink as Link } from '@/shared/navigation/service-evidence-link';
import { buildMonitorDetailPath } from '@/shared/navigation/app-paths';
import { formatShortLocalTime } from '@/shared/time';
import { useServiceMonitorEvidence } from '../controller/use-service-monitor-evidence';

type Props = {
  id: string;
  name: string;
  entityId: string;
  start: number;
  end: number;
  timeZone: string;
  anchor?: number | undefined;
};
type Read = ReturnType<typeof useServiceMonitorEvidence>;

export function ServiceMonitorEvidence(props: Props) {
  const { t } = useTranslation();
  const { id, name, start, end } = props;
  return (
    <Flex vertical gap="small">
      <Link to={buildMonitorDetailPath(id)}>{name}</Link>
      {end - start > 86_400_000 ? <span>{t('services.changes.monitorLimit')}</span> : <ProbeEvidence {...props} />}
    </Flex>
  );
}

function ProbeEvidence(props: Props) {
  const { id, entityId, start, end, timeZone, anchor } = props;
  const { t } = useTranslation();
  const read = useServiceMonitorEvidence(id, entityId, start, end);
  const alerts = read.snapshot?.alerts.activeCount;
  return (
    <>
      {anchor !== undefined && anchor > start && anchor < end && <AlertProbe {...props} end={anchor} />}
      <Probe read={read} timeZone={timeZone} label={t('monitorSignals.collection.last')} />
      {alerts != null && (
        <span>
          {t('services.linkedAlerts')} · {alerts}
        </span>
      )}
    </>
  );
}

function AlertProbe({ id, entityId, start, end, timeZone }: Props) {
  const { t } = useTranslation();
  const read = useServiceMonitorEvidence(id, entityId, start, end);
  return <Probe read={read} timeZone={timeZone} label={t('services.changes.atAlertProbe')} />;
}

function Probe({ read, timeZone, label }: { read: Read; timeZone: string; label: string }) {
  const { t } = useTranslation();
  const { loading, snapshot } = read;
  const event = snapshot?.collection.event;
  return (
    <Flex gap="small" wrap align="center">
      <span>{label}</span>
      {event ? (
        <>
          <time>{formatShortLocalTime(event.observedAt, { date: true, timeZone })}</time>
          <Tag color={event.outcome === 'SUCCESS' ? 'success' : 'error'}>
            {t('monitorSignals.collection.outcomes.' + event.outcome.toLowerCase())}
          </Tag>
          {event.failureClass !== 'NONE' && (
            <span>{t('monitorSignals.collection.failureClasses.' + event.failureClass)}</span>
          )}
          {event.durationMillis >= 0 && <span>{event.durationMillis} ms</span>}
        </>
      ) : (
        <span role="status">
          {t('services.state.' + (loading ? 'loading' : (snapshot?.collection.state ?? 'unavailable')))}
        </span>
      )}
    </Flex>
  );
}
