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

import { BranchesOutlined, CodeOutlined, DeploymentUnitOutlined } from '@ant-design/icons';
import { Typography } from 'antd';
import { Outbound, ReleaseHeading } from './change-release';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTimeRange } from '@/shared/time';
import {
  pipelineLabel,
  candidateRevisions,
  versionEvidence,
  type ChangeContext,
  type ObservedRelease,
  type Release
} from '../model/service-changes';
import { deliveryLinks } from '../model/delivery-links';
import { normalizeDeliveryUrl, type DeliverySettings } from '../model/delivery-settings';
import styles from './change-summary.module.css';

type Props = {
  data: ChangeContext;
  rows: Release[];
  selected: Release | undefined;
  timeZone: string;
  settings: DeliverySettings | undefined;
  anchor?: number | undefined;
};

export function ChangeSummary(props: Props) {
  const { data, selected, rows, timeZone } = props;
  const { t } = useTranslation();
  const match = versionEvidence(selected, rows, data.versions);
  return (
    <section className={styles.summary} aria-label={t('services.changes.selection')} aria-live="polite">
      <ReleaseHeading {...props} match={match} />
      <div className={styles.details}>
        <div>
          <span className={styles.label}>
            <DeploymentUnitOutlined /> {t('services.changes.observedVersions')}
          </span>
          <div className={styles.observed}>
            {data.versions.map(item => (
              <VersionSources key={item.version} row={item} timeZone={timeZone} settings={props.settings} />
            ))}
            {data.telemetry === 'unavailable'
              ? t(data.versions.length ? 'services.changes.partialTelemetry' : 'services.changes.telemetryUnavailable')
              : !data.versions.length && t('serviceMap.context.noVersions')}
          </div>
        </div>
        <SourceLinks {...props} />
        <BuildLinks {...props} />
      </div>
      {match === 'ambiguous' && <Revisions {...props} />}
    </section>
  );
}

function VersionSources({ row, timeZone, settings }: Pick<Props, 'timeZone' | 'settings'> & { row: ObservedRelease }) {
  const { t } = useTranslation();
  const labels = (signals: ObservedRelease['signals']) =>
    signals.map(signal => t('services.changes.' + signal)).join(' · ');
  return (
    <details>
      <summary>
        <strong>{row.version}</strong> <span>{labels(row.signals)}</span>
      </summary>
      <time>{formatShortLocalTimeRange(row.firstSeen, row.lastSeen, { timeZone, date: true })}</time>
      {row.revisions.map(item => (
        <div className={styles.values} key={JSON.stringify([item.repositoryUrl, item.commitSha])}>
          <Outbound url={deliveryLinks(item, settings).commit}>
            {item.repositoryUrl.replace(/^https:\/\//u, '')} · {item.commitSha.slice(0, 8)}
          </Outbound>
          <small>{labels(item.signals)}</small>
        </div>
      ))}
    </details>
  );
}

function SourceLinks({ selected, settings }: Props) {
  const { t } = useTranslation();
  const event = selected?.event;
  const links = deliveryLinks(event, settings);
  const locations = settings?.locations ?? [];
  return (
    <div>
      <span className={styles.label}>
        <CodeOutlined /> {t('services.changes.repository')}
      </span>
      <RepositoryNames {...{ event, links, locations }} />
      <div className={styles.values}>
        {event?.commitSha && (
          <span className={styles.hash}>
            <Outbound url={links.commit}>{event.commitSha.slice(0, 8)}</Outbound>
            <Typography.Text copyable={{ text: event.commitSha }} />
          </span>
        )}
        {event?.pullRequest && <Outbound url={links.request}>#{event.pullRequest}</Outbound>}
        {event?.repositoryUrl && !links.repository && <small>{t('services.changes.unconfirmed')}</small>}
      </div>
    </div>
  );
}

function RepositoryNames({
  event,
  links,
  locations
}: {
  event: Release['event'];
  links: ReturnType<typeof deliveryLinks>;
  locations: DeliverySettings['locations'];
}) {
  return (
    <div className={styles.values}>
      {event?.repositoryUrl ? (
        <Outbound url={links.repository}>{event.repositoryUrl.replace(/^https:\/\//u, '')}</Outbound>
      ) : (
        locations.map(location => (
          <Outbound key={location.id} url={normalizeDeliveryUrl(location.repositoryUrl, location.provider)}>
            {location.repositoryUrl.replace(/^https:\/\//u, '')}
          </Outbound>
        ))
      )}
      {!event?.repositoryUrl && !locations.length && '—'}
    </div>
  );
}

function BuildLinks({ selected, settings }: Props) {
  const { t } = useTranslation();
  const event = selected?.event;
  const links = deliveryLinks(event, settings);
  return (
    <div>
      <span className={styles.label}>
        <BranchesOutlined /> {t('services.changes.pipeline')}
      </span>
      <div className={styles.values}>
        <Outbound url={links.run}>{pipelineLabel(selected)}</Outbound>
        {links.job && <Outbound url={links.job}>{t('services.changes.job')}</Outbound>}
        {links.deployment && <Outbound url={links.deployment}>{t('services.changes.deployment')}</Outbound>}
        {event?.runUrl && !links.run && <small>{t('services.changes.unconfirmed')}</small>}
      </div>
      {event?.artifact && (
        <Typography.Text className={styles.hash ?? ''} copyable>
          {event.artifact}
        </Typography.Text>
      )}
    </div>
  );
}

function Revisions({ rows, selected, settings, data }: Props) {
  const { t } = useTranslation();
  return (
    <div className={styles.values}>
      <span>{t('services.changes.candidates')}</span>
      {candidateRevisions(rows, selected?.version, data.versions).map(event => (
        <Outbound
          key={JSON.stringify([event.repositoryUrl, event.commitSha])}
          url={deliveryLinks(event, settings).commit}
        >
          {event.repositoryUrl && event.repositoryUrl.replace(/^https:\/\//u, '') + ' · '}
          {event.commitSha?.slice(0, 8)}
        </Outbound>
      ))}
    </div>
  );
}
