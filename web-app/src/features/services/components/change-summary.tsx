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

import { BranchesOutlined, DeploymentUnitOutlined } from '@ant-design/icons';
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
import { releaseSource } from '../model/release-investigation';
import { deliveryLinks, unconfirmedPipeline } from '../model/delivery-links';
import { SourceLinks } from './change-source';
import type { DeliverySettings } from '../model/delivery-settings';
import styles from './change-summary.module.css';

type Props = {
  data: ChangeContext;
  rows: Release[];
  selected: Release | undefined;
  timeZone: string;
  settings: DeliverySettings | undefined;
  anchor?: number | undefined;
  diffUrl?: string | undefined;
  loadingSettings?: boolean | undefined;
};

export function ChangeSummary(props: Props) {
  const { data, selected, rows, timeZone } = props;
  const { t } = useTranslation();
  const source = releaseSource(data, rows, selected);
  const match = source.kind === 'ambiguous' ? 'ambiguous' : versionEvidence(selected, rows, data.versions);
  return (
    <section className={styles.summary} aria-label={t('services.changes.selection')} aria-live="polite">
      <ReleaseHeading {...props} match={match} />
      <div className={styles.details}>
        <SourceLinks {...props} source={source} />
        <BuildLinks {...props} />
        <div>
          <span className={styles.label}>
            <DeploymentUnitOutlined aria-hidden /> {t('services.changes.observedVersions')}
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
      </div>
      {match === 'ambiguous' ? <Revisions {...props} /> : <SourceNote source={source} />}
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

type Source = ReturnType<typeof releaseSource>;

function SourceNote({ source }: { source: Source }) {
  const { t, i18n } = useTranslation();
  const labels = source.signals?.map(signal => t('services.changes.' + signal));
  const signals = labels && new Intl.ListFormat(i18n.language).format(labels);
  if (source.kind === 'partial' || (source.kind === 'missing' && !source.code)) return null;
  const kind = {
    matched: 'commitMatch',
    runtime: 'runtimeOnly',
    attempt: 'attemptOnly',
    deployment: 'reportedOnly',
    missing: 'noCommit',
    ambiguous: 'ambiguousRevision'
  }[source.kind];
  return <div className={styles.note}>{t('services.changes.' + kind, { signals })}</div>;
}

function BuildLinks({ selected, settings, loadingSettings }: Props) {
  const { t } = useTranslation();
  const event = selected?.event;
  const links = deliveryLinks(event, settings);
  const blocked = unconfirmedPipeline(event, links);
  return (
    <div>
      <span className={styles.label}>
        <BranchesOutlined aria-hidden /> {t('services.changes.pipeline')}
      </span>
      <div className={styles.values}>
        <Outbound url={links.run}>{pipelineLabel(selected, links.run)}</Outbound>
        {links.job && <Outbound url={links.job}>{t('services.changes.job')}</Outbound>}
        {links.deployment && <Outbound url={links.deployment}>{t('services.changes.deployment')}</Outbound>}
        {blocked && !loadingSettings && <small>{t('services.changes.unconfirmed')}</small>}
      </div>
      {event?.artifact && (
        <Typography.Text className={styles.hash ?? ''} copyable={{ text: event.artifact }} title={event.artifact}>
          {event.artifact.replace(/^(sha256:[0-9a-f]{12})[0-9a-f]{46}([0-9a-f]{6})$/u, '$1…$2')}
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
