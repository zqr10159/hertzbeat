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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { ServiceEvidenceLink as Link } from '@/shared/navigation/service-evidence-link';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { versionFindings, windowFailure, releaseForFailure } from '../model/release-investigation';
import { formatMeasure } from '../model/insight-measure';
import { buildResourceSamplePath } from '../model/services-navigation';
import type { ServiceInsight } from '../model/service-insights';
import type { Release } from '../model/service-changes';
import styles from './change-summary.module.css';

type Props = {
  query: ServicesQuery;
  findings: ServiceInsight[];
  selected: Release | undefined;
  rows?: Release[] | undefined;
  select?: ((key: string) => void) | undefined;
};

export function ChangeImpact(props: Props) {
  const { query, findings, selected } = props;
  const { t } = useTranslation();
  if (selected && selected.status !== 'SUCCESS') return null;
  const matches = versionFindings(findings, selected);
  const showOther = (query.anchor !== undefined || !selected) && matches[0]?.kind !== 'ERROR_RATE';
  return (
    <>
      {matches.length > 0 && (
        <div className={styles.impact}>
          <span>{t('services.changes.versionWindow', { version: selected?.version })}</span>
          {matches.map(row => (
            <ImpactMeasure key={row.kind} query={query} row={row} />
          ))}
        </div>
      )}
      {showOther && <OtherVersion {...props} />}
    </>
  );
}

function OtherVersion({ query, findings, selected, select, rows }: Props) {
  const { t } = useTranslation();
  const row = windowFailure(findings, selected);
  if (!row) return null;
  const release = rows && releaseForFailure(rows, row, query.anchor ?? row.seenAt);
  return (
    <div className={styles.impact}>
      <strong>{t('services.changes.windowFailure', { version: row.value })}</strong>
      <ImpactMeasure query={query} row={row} />
      {select && release && (
        <Button size="small" onClick={() => select(release.key)}>
          {t('services.changes.investigateVersion', { version: row.value })}
        </Button>
      )}
    </div>
  );
}

type MeasureProps = { query?: ServicesQuery; row: ServiceInsight; className?: string | undefined };

export function ImpactMeasure({ query, row, className = styles.measure }: MeasureProps) {
  const { t, i18n } = useTranslation();
  const sample =
    query && buildResourceSamplePath(query, { traceId: row.traceId, spanId: row.spanId, sampleTime: row.seenAt });
  const name = t(row.kind === 'ERROR_RATE' ? 'services.errorRate' : 'services.insights.latency');
  return (
    <span className={className}>
      <span>{name}</span>
      <strong>{formatMeasure(row.kind, row.cohort, i18n.language)}</strong>
      {row.kind === 'ERROR_RATE' && (
        <span>
          {t('services.changes.failedRequests')}{' '}
          <span>
            {row.cohort.errors} / {row.cohort.requests}
          </span>
        </span>
      )}
      <span>{t('services.insights.comparison')}</span>
      <span>{formatMeasure(row.kind, row.comparison, i18n.language)}</span>
      {sample && (
        <Link to={sample}>
          {t(row.kind === 'ERROR_RATE' ? 'serviceMap.context.openFailedTrace' : 'services.changes.latencySample')}
        </Link>
      )}
    </span>
  );
}
