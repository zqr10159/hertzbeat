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

import { CheckOutlined, RollbackOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime, formatShortLocalTimeRange } from '@/shared/time';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { DeliverySettings } from '../model/delivery-settings';
import { deliveryLinks } from '../model/delivery-links';
import type { PhaseEvidence, PhaseResult } from '../model/rollback-evidence';
import { pipelineLabel, type Release } from '../model/service-changes';
import { Outbound } from './change-release';
import { RequestCount, RevisionTraffic } from './revision-traffic';
import styles from './rollback-review.module.css';

type Review = {
  before: PhaseResult;
  after: PhaseResult | undefined;
  baseline: PhaseResult | undefined;
  restoredArtifact: boolean;
};
type Actions = {
  query: ServicesQuery;
  selected: Release | undefined;
  select: (key: string) => void;
  settings: DeliverySettings | undefined;
  timeZone: string;
};

export function DeploymentReview({ review, ...actions }: Actions & { review: Review }) {
  const { t } = useTranslation();
  const title = t(review.after ? 'services.changes.rollbackReview' : 'services.changes.traffic.comparison');
  return (
    <section className={styles.review} aria-label={title}>
      <div className={styles.heading}>
        <strong>
          {review.after && <RollbackOutlined aria-hidden />} {title}
        </strong>
        <span>{t('services.changes.phaseMeasure')}</span>
        {review.restoredArtifact && (
          <span>
            <CheckOutlined aria-hidden /> {t('services.changes.sameArtifact')}
          </span>
        )}
      </div>
      <ol className={styles.stages} aria-live="polite">
        {review.baseline && <Stage name="baseline" phase={review.baseline} {...actions} />}
        <Stage name={review.after ? 'before' : 'selected'} phase={review.before} {...actions} />
        {review.after && <Stage name="after" phase={review.after} {...actions} />}
      </ol>
    </section>
  );
}

function Stage({
  name,
  phase,
  query,
  selected,
  select,
  settings,
  timeZone
}: Actions & {
  name: 'baseline' | 'before' | 'after' | 'selected';
  phase: PhaseResult;
}) {
  const { t } = useTranslation();
  const { row, start, end, evidence } = phase;
  const active = row.key === selected?.key;
  const label = t('services.changes.phase.' + name);
  const period = end > start ? formatShortLocalTimeRange(start, end, { timeZone }) : undefined;
  return (
    <li aria-current={active ? 'true' : undefined}>
      <div className={styles.line}>
        <span>{label}</span>
        {active || name === 'baseline' ? (
          <strong>{row.version}</strong>
        ) : (
          <Button
            type="link"
            size="small"
            onClick={() => select(row.key)}
            aria-label={t('services.changes.viewStage', { stage: label, version: row.version })}
          >
            {row.version}
          </Button>
        )}
        <PhaseCount evidence={evidence} />
      </div>
      <div className={styles.line}>
        <PhaseRun row={row} settings={settings} />
        {row.event.commitSha && <code title={row.event.commitSha}>{row.event.commitSha.slice(0, 8)}</code>}
        <time title={period} dateTime={new Date(row.time).toISOString()}>
          {formatShortLocalTime(row.time, { timeZone })}
        </time>
      </div>
      <RevisionTraffic {...{ evidence, query, settings }} />
    </li>
  );
}

export function PhaseRun({ row, settings }: Pick<Actions, 'settings'> & { row: Release }) {
  const { run } = deliveryLinks(row.event, settings);
  if (!row.event?.pipelineId && !run) return null;
  return <Outbound url={run}>{pipelineLabel(row, run)}</Outbound>;
}

export function PhaseCount({ evidence }: { evidence: PhaseEvidence }) {
  const { t } = useTranslation();
  if (!('groups' in evidence)) return <span>{t('services.changes.phase.' + evidence.kind)}</span>;
  return (
    <>
      {evidence.kind !== 'measured' && <span>{t('services.changes.phase.' + evidence.kind)}</span>}
      <RequestCount {...evidence} verified={evidence.kind === 'measured'} />
    </>
  );
}
