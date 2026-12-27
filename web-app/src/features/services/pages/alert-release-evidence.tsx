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

import type { TimelineZoom } from '../controller/use-alert-timeline-zoom';
import type { ExactTimeWindow } from '@/shared/query-context';
import { useTranslation } from 'react-i18next';
import { buildServicesPath, type ServicesQuery } from '@/shared/navigation/services-path';
import { serviceEvidenceTarget } from '@/shared/navigation/service-return-state';
import { serviceEntryState, type ServiceLocation } from '@/shared/navigation/service-visit';
import { buildResourceSamplePath } from '../model/services-navigation';
import type { ServiceInsight } from '../model/service-insights';
import { useServiceChangeRead } from '../controller/use-service-changes';
import { useDeliverySettings } from '../controller/use-delivery-settings';
import { usePhaseEvidence } from '../controller/use-rollback-evidence';
import { rollbackPair } from '../model/rollback-evidence';
import { useTraceInsights } from '../controller/use-service-insights';
import { serviceProviderScope } from '../model/service-provider-scope';
import { releases, selectRelease, type ChangeContext, type Release } from '../model/service-changes';
import {
  alertTraffic,
  releaseSource,
  versionFindings,
  selectionMessage,
  windowFailure
} from '../model/release-investigation';
import { AlertChangeTimeline } from '../components/alert-change-timeline';
import { AlertReleaseSummary } from '../components/alert-release-summary';

type Props = {
  zoom?: TimelineZoom | undefined;
  query: ServicesQuery;
  origin: ServiceLocation;
  evidenceEnd: number;
  onWindowChange?: ((window: ExactTimeWindow) => void) | undefined;
  errorVersion?: string | undefined;
  logTraceId?: string | undefined;
};

export function AlertReleaseEvidence(props: Props) {
  const { t } = useTranslation();
  const state = useServiceChangeRead(props.query);
  const { data, read, workspace, deployment } = state;
  if (!workspace || read.isError || !state.scope) return <span>{t('services.changes.unavailable')}</span>;
  if (!data || read.isFetching) return <span role="status">{t('services.state.loading')}</span>;
  if (!deployment)
    return (
      <span>{t(data.state === 'ambiguous' ? 'services.changes.chooseHint' : 'services.changes.unboundHint')}</span>
    );
  return <ResolvedRelease {...props} query={deployment} data={data} />;
}

function ResolvedRelease(props: Props & { data: ChangeContext }) {
  const { data, query, origin, evidenceEnd } = props;
  const rows = releases(data);
  const selected = selectRelease(rows, query.anchor ?? data.end, undefined, data.truncated);
  const source = releaseSource(data, rows, selected);
  const traffic = alertTraffic(data, rows, selected, source, evidenceEnd);
  const after = rollbackPair(data, rows, selected)?.after;
  const evidence = usePhaseEvidence(after);
  const settings = useReleaseSettings(data, source, rows);
  const scope = serviceProviderScope({ query: { ...query, end: evidenceEnd } });
  const insights = useTraceInsights(scope, data.workspaceId);
  const findings = insights.kind === 'ready' ? insights.data.findings : [];
  const finding = versionFindings(findings, selected)[0];
  const other = finding?.kind === 'ERROR_RATE' ? undefined : windowFailure(findings, selected);
  const loading = insights.kind === 'loading' || settings.isFetching;
  return (
    <AlertReleaseSummary
      {...{ query, selected, source, origin, traffic, finding, other, loading }}
      timeline={
        canPlotAlertChanges(data, rows, evidenceEnd) && (
          <AlertChangeTimeline
            {...{ data, rows, selected, query }}
            settings={settings.data}
            loadingSettings={settings.isFetching}
            zoom={props.zoom}
            onWindowChange={props.onWindowChange}
            target={(row, range) => releaseTarget(props, row, range ?? {})}
          />
        )
      }
      metrics={source.kind === 'ambiguous' ? undefined : metricTarget(props, selected, data)}
      after={after && { ...after, evidence }}
      settings={settings.data}
      reason={selectionMessage(rows, query.anchor)}
      inspect={inspectionTarget(props, selected, source, finding)}
      failedTrace={failedTraceTarget(
        query,
        other ?? finding,
        origin,
        loading ? undefined : traffic.sample,
        props,
        selected
      )}
    />
  );
}

function canPlotAlertChanges(data: ChangeContext, rows: Release[], evidenceEnd: number) {
  return data.end === evidenceEnd && (data.trend.length > 0 || rows.length > 0);
}

function useReleaseSettings(data: ChangeContext, source: ReturnType<typeof releaseSource>, rows: Release[]) {
  const linkable =
    rows.some(row => row.event?.pipelineId || row.event?.repositoryUrl) ||
    (source.kind !== 'ambiguous' && !!source.code?.repositoryUrl);
  const read = useDeliverySettings(data.workspaceId, linkable ? (data.entityId ?? undefined) : undefined);
  return { isFetching: read.isFetching, data: linkable && !read.isError && !read.isFetching ? read.data : undefined };
}

function metricTarget(scope: Props, selected: Release | undefined, data: ChangeContext) {
  if (!selected?.event || data.truncated || data.telemetry !== 'ready') return;
  const observed = data.versions.find(item => item.version === selected.version);
  if (!observed?.signals.includes('metrics') || observed.lastSeen < selected.time) return;
  return releaseTarget(scope, selected, { insightSource: 'infrastructure' });
}

function inspectionTarget(
  props: Props,
  selected: ReturnType<typeof selectRelease>,
  source: ReturnType<typeof releaseSource>,
  finding: ServiceInsight | undefined
) {
  if (!selected || !source.signals?.includes('logs')) return;
  const hasError =
    (props.errorVersion && props.errorVersion === selected.version) ||
    (finding?.kind === 'ERROR_RATE' && finding.cohort.errors > 0);
  if (!hasError) return;
  return releaseTarget(props, selected, { inspect: 'commit' });
}

function releaseTarget(
  { query, origin }: Props,
  selected: Release,
  target: Pick<ServicesQuery, 'inspect' | 'insightSource' | 'start' | 'end' | 'anchor'>
) {
  const to = buildServicesPath({ ...query, deploymentEvent: selected.key, ...target });
  return { to, state: serviceEntryState(to, origin.state ?? {}, origin.owner) };
}

function failedRequest(finding: ServiceInsight | undefined) {
  if (finding?.kind === 'ERROR_RATE' && finding.cohort.errors) return finding;
}

function failedTraceTarget(
  query: ServicesQuery,
  finding: ServiceInsight | undefined,
  origin: ServiceLocation,
  sample: ReturnType<typeof alertTraffic>['sample'],
  { logTraceId, errorVersion }: Props,
  selected: Release | undefined
) {
  const failure = failedRequest(finding);
  const row = failure ? { ...failure, sampleTime: failure.seenAt } : sample;
  if (!row || row.traceId === logTraceId) return;
  if (logTraceId && errorVersion && errorVersion === (failure?.value ?? selected?.version)) return;
  const target = buildResourceSamplePath(query, row);
  return target ? serviceEvidenceTarget(target, query, origin) : undefined;
}
