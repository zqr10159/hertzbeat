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

import { FileSearchOutlined } from '@ant-design/icons';
import type { ComponentProps } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceLocation } from '@/shared/navigation/service-visit';
import type { DeliverySettings } from '../model/delivery-settings';
import { deliveryLinks } from '../model/delivery-links';
import { ChangeTimeline } from './change-timeline';
import { ImpactMeasure } from './change-impact';
import type { alertTraffic, releaseSource } from '../model/release-investigation';
import { changeKey, type Release } from '../model/service-changes';
import type { ServiceInsight } from '../model/service-insights';
import { rollbackFinding, type PhaseResult } from '../model/rollback-evidence';
import { PhaseCount, PhaseRun } from './rollback-review';
import { RequestCount, RevisionTraffic } from './revision-traffic';
import { AlertOffset, Outbound } from './change-release';
import styles from './alert-release-summary.module.css';

type Props = {
  query: ServicesQuery;
  origin: ServiceLocation;
  selected: Release | undefined;
  timeline: Pick<ComponentProps<typeof ChangeTimeline>, 'start' | 'end' | 'trend' | 'rows' | 'select'> | undefined;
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
  const { query, selected, loading, timeline, other, settings, origin } = props;
  const scope = [query.serviceName, query.serviceNamespace, query.environment].filter(Boolean).join(' / ');
  return (
    <div className={styles.summary} aria-busy={loading}>
      <div className={styles.layout} data-chart={!!timeline}>
        {timeline && (
          <div className={styles.chart}>
            <ChangeTimeline
              {...timeline}
              selected={selected}
              timeZone={query.timeZone ?? 'UTC'}
              anchor={query.anchor}
            />
          </div>
        )}
        <div className={styles.details} aria-live="polite">
          <strong className={styles.identity}>{scope}</strong>
          {selected ? <Deployment {...props} selected={selected} /> : <span>{t(changeKey(props.reason))}</span>}
          {other && (
            <div className={styles.line}>
              <strong>{t(changeKey('windowFailure'), { version: other.value })}</strong>
              <ImpactMeasure className={styles.metric} row={other} />
              {props.failedTrace && <Link {...props.failedTrace}>{t('serviceMap.context.openFailedTrace')}</Link>}
            </div>
          )}
        </div>
      </div>
      {props.after && <AfterRollback phase={props.after} {...{ settings, query, origin }} />}
    </div>
  );
}

function Deployment(props: Props & { selected: Release }) {
  const { t } = useTranslation();
  const { selected, query, settings, finding, other, inspect, failedTrace, metrics } = props;
  return (
    <>
      <div className={styles.line}>
        <span>{t(changeKey('preAlert'))}</span>
        <strong>{selected.version || t(changeKey('noVersion'))}</strong>
        {selected.event?.rollback && <span>{t(changeKey('rollback'))}</span>}
        {query.anchor !== undefined && (
          <time>
            <AlertOffset anchor={query.anchor} time={selected.time} />
          </time>
        )}
      </div>
      <div className={styles.line}>
        {finding && <ImpactMeasure className={styles.metric} row={finding} />}
        <WindowRequests {...props} />
      </div>
      <CodeEvidence {...props} />
      {selected.event?.pipelineId && (
        <div className={styles.line}>
          <span>{t(changeKey('pipeline'))}</span>
          <PhaseRun row={selected} settings={settings} />
        </div>
      )}
      <div className={styles.links}>
        {inspect && (
          <Link className={styles.inspect} {...inspect}>
            <FileSearchOutlined aria-hidden /> {t(changeKey('inspectCommit'))}
          </Link>
        )}
        {!other && failedTrace && <Link {...failedTrace}>{t('serviceMap.context.openFailedTrace')}</Link>}
        {metrics && <Link {...metrics}>{t(changeKey('serviceMetrics'))}</Link>}
      </div>
    </>
  );
}

function WindowRequests({ loading, finding, other, traffic }: Props) {
  const { t } = useTranslation();
  if (loading || other || finding?.kind === 'ERROR_RATE' || !traffic.counts?.requests) return null;
  return (
    <span>
      {t(changeKey(traffic.sample ? 'traffic.commitRequests' : 'windowRequests'))} <RequestCount {...traffic.counts} />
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
        <span>{t(changeKey('rolledBackTo'), { version: row.version })}</span>
        <PhaseRun row={row} settings={settings} />
        <span>{t(changeKey('afterErrors'))}</span>
        <PhaseCount evidence={evidence} />
        {'errors' in evidence && evidence.errors > 0 && <strong>{t(changeKey('rollbackErrors'))}</strong>}
        {finding && <span>{t(changeKey('traffic.' + finding))}</span>}
      </div>
      <RevisionTraffic {...{ query, origin, settings, evidence }} />
    </div>
  );
}

function CodeEvidence({ source, settings, loading }: Props) {
  const { t } = useTranslation();
  const { code, kind } = source;
  if (kind === 'ambiguous') return <span>{t(changeKey('ambiguousRevision'))}</span>;
  if (!code?.repositoryUrl && !code?.commitSha) return <span>{t(changeKey('noCommit'))}</span>;
  const links = deliveryLinks(code, settings);
  return (
    <>
      {code.repositoryUrl && (
        <div className={styles.line}>
          <span>{t(changeKey('repoLabel'))}</span>
          <Outbound url={links.repository}>{code.repositoryUrl.replace(/^https:\/\/[^/]+\//u, '')}</Outbound>
        </div>
      )}
      {code.commitSha && (
        <div className={styles.line}>
          <span>{t(changeKey(kind === 'runtime' ? 'runtimeCommit' : 'commit'))}</span>
          <Outbound url={links.commit}>
            <code>{code.commitSha.slice(0, 8)}</code>
          </Outbound>
        </div>
      )}
      {code.repositoryUrl && !links.repository && !loading && <span>{t(changeKey('unconfirmed'))}</span>}
    </>
  );
}
