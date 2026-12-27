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

import { Segmented } from 'antd';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ServiceEvidenceLink as Link } from '@/shared/navigation/service-evidence-link';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { changeKey, type ChangeContext } from '../model/service-changes';
import type { ChangeLogSlot, ChangeMonitorSlot } from '../model/change-slots';
import type { IssueSourceResolver } from '../model/delivery-links';
import type { ServiceRead } from '../model/services-model';
import type { ServiceInsights } from '../model/service-insights';
import type { ServiceLogInsights } from '../model/service-log-insights';
import type { ServiceInfrastructureInsights } from '../model/service-infrastructure-insights';
import { useSharedTimeOptional } from '@/shared/time';
import { ServiceRuntimeSection, type ServiceRuntimeSlot } from './service-runtime-section';
import {
  buildServiceRuntimeQuery,
  buildServiceLogPatternQuery,
  buildServiceSignalPath
} from '../model/services-navigation';
import { buildInfrastructureSamplePath } from '../model/service-infrastructure-sample';
import { ServiceInfrastructureInsightResults } from './service-infrastructure-insight-results';
import { ServiceInsightResults } from './service-insight-results';
import { BoundMonitors } from './change-monitor-evidence';
import styles from './service-changes.module.css';

type Props = ChangeMonitorSlot &
  ChangeLogSlot &
  ServiceRuntimeSlot & {
    data: ChangeContext;
    query: ServicesQuery;
    selectedVersion: string | undefined;
    sourceFor?: IssueSourceResolver | undefined;
    inspectCommit?: boolean | undefined;
    onDismiss?: (() => void) | undefined;
    insights: {
      scope: { params: string } | undefined;
      result: ServiceRead<ServiceInsights>;
      logs: ServiceRead<ServiceLogInsights>;
      infrastructure: ServiceRead<ServiceInfrastructureInsights>;
    };
  };
const sources = ['traces', 'logs', 'metrics', 'monitors'] as const;
type Source = (typeof sources)[number];

export function ChangeEvidence(props: Props) {
  const { t } = useTranslation();
  const { data, query, insights, inspectCommit } = props;
  const target = useRef<HTMLElement>(null);
  const focusSource = inspectCommit ? 'logs' : query.insightSource;
  const fromCommitLink = inspectCommit && query.inspect === 'commit';
  useEffect(() => {
    const section = target.current;
    if (!focusSource || !section) return;
    // Browser Back can restore a focused error panel from the query cache before this effect runs.
    if (!section.contains(document.activeElement)) section.focus({ preventScroll: true });
    const start = fromCommitLink && section.closest('[data-service-changes]');
    (start || section).scrollIntoView?.({ block: 'start' });
  }, [focusSource, fromCommitLink]);
  const [source, select] = useState<Source>(() => {
    if (focusSource === 'logs') return 'logs';
    if (focusSource === 'infrastructure') return 'metrics';
    return data.telemetry === 'unavailable' && data.monitors.length ? 'monitors' : 'traces';
  });
  const results = { traces: insights.result, logs: insights.logs, metrics: insights.infrastructure };
  const signal = source === 'monitors' ? undefined : source;
  const current = signal ? signalQuery(query, signal) : query;
  const label = (key: Source) => {
    const result = key === 'monitors' ? undefined : results[key];
    const count =
      key === 'monitors' ? data.monitors.length : result?.kind === 'ready' ? result.data.totalFindings : undefined;
    return t(changeKey(key)) + (count ? ' · ' + count : '');
  };
  const heading = t(changeKey('evidence'));
  return (
    <section
      ref={target}
      tabIndex={-1}
      data-inspect={Boolean(focusSource)}
      className={styles.evidence}
      aria-label={heading}
    >
      <div className={styles.heading}>
        <h3>
          {heading}
          {props.selectedVersion && inspectCommit && <span> · {props.selectedVersion}</span>}
        </h3>
        {signal && (
          <Link to={buildServiceSignalPath(current, signal)}>
            {t({ logs: 'services.openLogs', metrics: 'services.openMetrics', traces: 'services.openTraces' }[signal])}
          </Link>
        )}
      </div>
      <Segmented<Source>
        value={source}
        aria-label={heading}
        onChange={select}
        options={sources.map(value => ({ value, label: label(value) }))}
      />
      <div className={styles.evidenceBody}>
        {signal ? <SignalEvidence {...props} source={signal} query={current} /> : <BoundMonitors {...props} />}
      </div>
    </section>
  );
}

function SignalEvidence(props: Props & { source: Exclude<Source, 'monitors'> }) {
  const tools = <SignalTools {...props} />;
  const first = props.source === 'metrics' || (props.source === 'logs' && props.inspectCommit);
  return (
    <>
      {first && tools}
      <Signal {...props} />
      {!first && tools}
    </>
  );
}

function signalQuery(query: ServicesQuery, signal: Exclude<Source, 'monitors'>): ServicesQuery {
  return { ...query, insightSource: ({ traces: 'apm', logs: 'logs', metrics: 'infrastructure' } as const)[signal] };
}

function SignalTools({
  query,
  data,
  source,
  selectedVersion,
  RuntimeMetrics,
  LogIssues,
  sourceFor,
  onDismiss,
  inspectCommit
}: Props & { source: Exclude<Source, 'monitors'> }) {
  const { t } = useTranslation();
  const revision = useSharedTimeOptional()?.refreshRevision ?? 0;
  if (!data.identity || source === 'traces') return null;
  const { serviceName, serviceNamespace, environment } = data.identity;
  const identity = {
    serviceName,
    serviceNamespace: serviceNamespace ?? null,
    deploymentEnvironment: environment ?? null
  };
  const window = { from: data.start, to: data.end };
  if (source === 'metrics')
    return (
      <ServiceRuntimeSection
        source={query}
        query={buildServiceRuntimeQuery(query, identity, window)}
        RuntimeMetrics={RuntimeMetrics}
      />
    );
  if (!LogIssues) return null;
  const release = selectedVersion && selectedVersion.length <= 256 ? selectedVersion : undefined;
  return (
    <Suspense fallback={<p role="status">{t('services.state.loading')}</p>}>
      <LogIssues
        query={buildServiceLogPatternQuery(query, identity)}
        window={window}
        revision={revision}
        release={release}
        inspectCommit={inspectCommit}
        onDismiss={onDismiss}
        sourceFor={sourceFor}
      />
    </Suspense>
  );
}

function Signal({ query, insights, source, selectedVersion }: Props & { source: Exclude<Source, 'monitors'> }) {
  const { t } = useTranslation();
  const { scope, infrastructure } = insights;
  if (source === 'metrics') {
    if (!scope || infrastructure.kind !== 'ready')
      return <p role="status">{t('services.state.' + infrastructure.kind)}</p>;
    return (
      <ServiceInfrastructureInsightResults
        data={infrastructure.data}
        timeZone={query.timeZone ?? 'UTC'}
        samplePath={row => buildInfrastructureSamplePath(query, scope.params, row)}
      />
    );
  }
  const read = source === 'traces' ? insights.result : insights.logs;
  if (read.kind !== 'ready') return <p role="status">{t('services.state.' + read.kind)}</p>;

  const data = read.data;
  const first = data.findings.find(row => row.dimension === 'service.version' && row.value === selectedVersion);
  return (
    <>
      {first && <p className={styles.hint}>{t(changeKey('matchHint'), { version: selectedVersion })}</p>}
      <ServiceInsightResults data={data} query={query} highlight={selectedVersion} />
    </>
  );
}
