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
import { Link } from 'react-router-dom';
import { ServiceEvidenceLink } from '@/shared/navigation/service-evidence-link';
import { serviceEvidenceTarget } from '@/shared/navigation/service-return-state';
import type { ServiceLocation } from '@/shared/navigation/service-visit';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { buildResourceSamplePath } from '../model/services-navigation';
import { deliveryLinks } from '../model/delivery-links';
import type { DeliverySettings } from '../model/delivery-settings';
import type { GroupEvidence, PhaseEvidence } from '../model/rollback-evidence';
import { changeKey } from '../model/service-changes';
import { Outbound } from './change-release';
import styles from './rollback-review.module.css';

type Context = {
  query: ServicesQuery;
  origin?: ServiceLocation | undefined;
  settings: DeliverySettings | undefined;
};

export function RequestCount({ errors, requests, verified }: { errors: number; requests: number; verified?: boolean }) {
  const { i18n } = useTranslation();
  const numbers = new Intl.NumberFormat(i18n.language);
  const color = errors ? styles.errors : verified ? styles.clean : undefined;
  return (
    <strong className={verified === undefined ? undefined : color}>
      {numbers.format(errors)} / {numbers.format(requests)}
    </strong>
  );
}

export function RevisionTraffic({ evidence, ...context }: Context & { evidence: PhaseEvidence }) {
  const { t } = useTranslation();
  if (!('groups' in evidence)) return null;
  const [only] = evidence.groups;
  if (evidence.kind === 'measured') {
    return only?.sample ? <FailureSample {...context} row={only} /> : null;
  }
  const rows = evidence.groups.map(row => (
    <RevisionRow key={JSON.stringify([row.version, row.repositoryUrl, row.commitSha])} row={row} {...context} />
  ));
  return (
    <div className={styles.breakdown}>
      {rows.slice(0, 3)}
      {rows.length > 3 && (
        <details>
          <summary>{t(changeKey('traffic.more'), { count: rows.length - 3 })}</summary>
          {rows.slice(3)}
        </details>
      )}
    </div>
  );
}

function RevisionRow({ row, ...context }: Context & { row: GroupEvidence }) {
  const { t } = useTranslation();
  const revision = { repositoryUrl: row.repositoryUrl, commitSha: row.commitSha };
  const commit = row.role === 'unknown' ? undefined : deliveryLinks(revision, context.settings).commit;
  return (
    <div className={styles.revision}>
      <span>{t(changeKey('traffic.' + row.role))}</span>
      {row.version && <bdi>{row.version}</bdi>}
      {row.role === 'other' && row.repositoryUrl && <bdi>{row.repositoryUrl.replace(/^https:\/\//u, '')}</bdi>}
      {row.commitSha && (
        <Outbound url={commit}>
          <code title={row.commitSha}>{row.commitSha.slice(0, 8)}</code>
        </Outbound>
      )}
      <RequestCount {...row} verified={row.role === 'target'} />
      <FailureSample {...context} row={row} />
    </div>
  );
}

function FailureSample({ row, query, origin }: Context & { row: GroupEvidence }) {
  const { t } = useTranslation();
  const to = row.sample && buildResourceSamplePath(query, row.sample);
  if (!to) return null;
  const version =
    [row.version, row.commitSha?.slice(0, 8)].filter(Boolean).join(' · ') || t(changeKey('traffic.unknown'));
  const label = t(changeKey('traffic.openFailure'), { version });
  const text = t('serviceMap.context.openFailedTrace');
  if (!origin)
    return (
      <ServiceEvidenceLink to={to} aria-label={label}>
        {text}
      </ServiceEvidenceLink>
    );
  const target = serviceEvidenceTarget(to, query, origin);
  return target ? (
    <Link {...target} aria-label={label}>
      {text}
    </Link>
  ) : null;
}
