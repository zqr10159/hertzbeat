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
import { ServiceEvidenceLink as Link } from '@/shared/navigation/service-evidence-link';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { formatMeasure } from '../model/insight-measure';
import { buildResourceSamplePath } from '../model/services-navigation';
import type { ServiceInsight } from '../model/service-insights';
import type { Release } from '../model/service-changes';
import styles from './change-summary.module.css';

type Props = {
  query: ServicesQuery;
  findings: ServiceInsight[];
  selected: Release | undefined;
};

export function ChangeImpact({ query, findings, selected }: Props) {
  const { t } = useTranslation();
  if (!selected?.version || selected.status !== 'SUCCESS') return null;
  const matches = findings.filter(
    row => row.dimension === 'service.version' && row.value === selected.version && row.seenAt >= selected.time
  );
  if (!matches.length) return null;
  return (
    <div className={styles.impact}>
      <span>{t('services.changes.versionWindow', { version: selected.version })}</span>
      {matches.map(row => (
        <ImpactMeasure key={row.kind} query={query} row={row} />
      ))}
    </div>
  );
}

function ImpactMeasure({ query, row }: { query: ServicesQuery; row: ServiceInsight }) {
  const { t, i18n } = useTranslation();
  const sample = buildResourceSamplePath(query, { traceId: row.traceId, spanId: row.spanId, sampleTime: row.seenAt });
  const name = t(row.kind === 'ERROR_RATE' ? 'services.errorRate' : 'services.insights.latency');
  return (
    <span className={styles.measure}>
      <span>{name}</span>
      <strong>{formatMeasure(row.kind, row.cohort, i18n.language)}</strong>
      <span>{t('services.insights.comparison')}</span>
      <span>{formatMeasure(row.kind, row.comparison, i18n.language)}</span>
      {sample && (
        <Link to={sample} aria-label={name + ' · ' + t('exploreLog.openTrace')}>
          {t('exploreLog.openTrace')}
        </Link>
      )}
    </span>
  );
}
