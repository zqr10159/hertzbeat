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

import { DeploymentUnitOutlined, FileSearchOutlined } from '@ant-design/icons';
import { Link, type LinkProps } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceLocation } from '@/shared/navigation/service-visit';
import type { DeliverySettings } from '../model/delivery-settings';
import { deliveryLinks } from '../model/delivery-links';
import { formatMeasure } from '../model/insight-measure';
import type { alertTraffic, releaseSource } from '../model/release-investigation';
import type { Release } from '../model/service-changes';
import type { ServiceInsight } from '../model/service-insights';
import { rollbackFinding, type PhaseResult } from '../model/rollback-evidence';
import { PhaseCount, PhaseRun } from './rollback-review';
import { RevisionTraffic } from './revision-traffic';
import { AlertOffset, Outbound } from './change-release';
import styles from './alert-release-summary.module.css';

type Props = {
  query: ServicesQuery;
  origin: ServiceLocation;
  selected: Release | undefined;
  reason: string;
  other: ServiceInsight | undefined;
  source: ReturnType<typeof releaseSource>;
  settings: DeliverySettings | undefined;
  finding: ServiceInsight | undefined;
  traffic: ReturnType<typeof alertTraffic>;
  loading: boolean;
  after: PhaseResult | undefined;
  metrics: Pick<LinkProps, 'to' | 'state'> | undefined;
  inspect: Pick<LinkProps, 'to' | 'state'> | undefined;
  failedTrace: Pick<LinkProps, 'to' | 'state'> | undefined;
};

export function AlertReleaseSummary(props: Props) {
  const { t } = useTranslation();
  const { query, selected, finding, loading } = props;
  return (
    <div className={styles.summary} aria-busy={loading} aria-live="polite">
      {selected ? (
        <AlertReleaseLine query={query} selected={selected} settings={props.settings} metrics={props.metrics} />
      ) : (
        <span>{t('services.changes.' + props.reason)}</span>
      )}
      {selected && (
        <div className={styles.line}>
          {finding && <Impact finding={finding} />}
          <WindowRequests {...props} />
          {!props.other && props.failedTrace && (finding?.kind === 'ERROR_RATE' || !loading) && (
            <Link {...props.failedTrace}>{t('serviceMap.context.openFailedTrace')}</Link>
          )}
          <CodeEvidence {...props} />
          {props.inspect && (
            <Link className={styles.inspect} {...props.inspect}>
              <FileSearchOutlined aria-hidden /> {t('services.changes.inspectCommit')}
            </Link>
          )}
        </div>
      )}
      {props.after && (
        <AfterRollback phase={props.after} settings={props.settings} query={query} origin={props.origin} />
      )}
      {props.other && (
        <div className={styles.line}>
          <strong>{t('services.changes.windowFailure', { version: props.other.value })}</strong>
          <Impact finding={props.other} />
          {props.failedTrace && <Link {...props.failedTrace}>{t('serviceMap.context.openFailedTrace')}</Link>}
        </div>
      )}
    </div>
  );
}

function WindowRequests({ loading, finding, other, traffic }: Props) {
  const { t, i18n } = useTranslation();
  if (loading || other || finding?.kind === 'ERROR_RATE' || !traffic?.requests) return null;
  const number = new Intl.NumberFormat(i18n.language);
  return (
    <span>
      {t(traffic.sample ? 'services.changes.traffic.commitRequests' : 'services.changes.windowRequests')}{' '}
      <strong>
        {number.format(traffic.errors)} / {number.format(traffic.requests)}
      </strong>
    </span>
  );
}

function AfterRollback({
  phase,
  settings,
  query,
  origin
}: Pick<Props, 'query' | 'origin' | 'settings'> & { phase: PhaseResult }) {
  const { t } = useTranslation();
  const { row, evidence } = phase;
  const finding = rollbackFinding(evidence);
  return (
    <div>
      <div className={styles.line}>
        <span>{t('services.changes.rolledBackTo', { version: row.version })}</span>
        <PhaseRun row={row} settings={settings} />
        <span>{t('services.changes.afterErrors')}</span>
        <PhaseCount evidence={evidence} />
        {'errors' in evidence && evidence.errors > 0 && <strong>{t('services.changes.rollbackErrors')}</strong>}
        {finding && <span>{t('services.changes.traffic.' + finding)}</span>}
      </div>
      <RevisionTraffic {...{ query, origin, settings, evidence }} />
    </div>
  );
}

function AlertReleaseLine({
  query,
  selected,
  settings,
  metrics
}: Pick<Props, 'query' | 'settings' | 'metrics'> & { selected: Release }) {
  const { t } = useTranslation();
  return (
    <div className={styles.line}>
      <DeploymentUnitOutlined aria-hidden />
      <span>{t('services.changes.preAlert')}</span>
      <strong>{selected.version || t('services.changes.noVersion')}</strong>
      <PhaseRun row={selected} settings={settings} />
      {selected.event?.rollback && <span>{t('services.changes.rollback')}</span>}
      {query.anchor !== undefined && (
        <time>
          <AlertOffset anchor={query.anchor} time={selected.time} />
        </time>
      )}
      <span>{[query.serviceName, query.serviceNamespace, query.environment].filter(Boolean).join(' / ')}</span>
      {metrics && <Link {...metrics}>{t('services.changes.serviceMetrics')}</Link>}
    </div>
  );
}

function Impact({ finding }: { finding: ServiceInsight }) {
  const { t, i18n } = useTranslation();
  const { kind, cohort, comparison } = finding;
  return (
    <span className={styles.metric}>
      {t(kind === 'ERROR_RATE' ? 'services.errorRate' : 'services.insights.latency')}
      <strong>{formatMeasure(kind, cohort, i18n.language)}</strong>
      {kind === 'ERROR_RATE' && (
        <span>
          {t('services.changes.failedRequests')} {cohort.errors} / {cohort.requests}
        </span>
      )}
      <span>
        {t('services.insights.comparison')} {formatMeasure(kind, comparison, i18n.language)}
      </span>
    </span>
  );
}

function CodeEvidence({ source, settings, loading }: Props) {
  const { t } = useTranslation();
  const { code, kind } = source;
  if (kind === 'ambiguous') return <span>{t('services.changes.ambiguousRevision')}</span>;
  if (!code?.repositoryUrl && !code?.commitSha) return <span>{t('services.changes.noCommit')}</span>;
  const links = deliveryLinks(code, settings);
  return (
    <>
      {code.repositoryUrl && (
        <Outbound url={links.repository}>{code.repositoryUrl.replace(/^https:\/\//u, '')}</Outbound>
      )}
      {code.commitSha && (
        <span>
          {t(kind === 'runtime' ? 'services.changes.runtimeCommit' : 'services.changes.commit')}{' '}
          <Outbound url={links.commit}>
            <code>{code.commitSha.slice(0, 8)}</code>
          </Outbound>
        </span>
      )}
      {code.repositoryUrl && !links.repository && !loading && <span>{t('services.changes.unconfirmed')}</span>}
    </>
  );
}
