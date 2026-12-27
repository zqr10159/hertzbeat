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
import { buildServicesPath, type ServicesQuery } from '@/shared/navigation/services-path';
import { serviceEvidenceTarget } from '@/shared/navigation/service-return-state';
import { serviceEntryState, type ServiceLocation } from '@/shared/navigation/service-visit';
import { buildResourceSamplePath } from '../model/services-navigation';
import type { ServiceInsight } from '../model/service-insights';
import { useServiceChangeRead } from '../controller/use-service-changes';
import { useDeliverySettings } from '../controller/use-delivery-settings';
import { usePhaseEvidence } from '../controller/use-rollback-evidence';
import { rollbackPair, type Phase } from '../model/rollback-evidence';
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
import { AlertReleaseSummary } from '../components/alert-release-summary';

type Props = {
  query: ServicesQuery;
  origin: ServiceLocation;
  errorVersion?: string | undefined;
};

export function AlertReleaseEvidence({ query, origin, errorVersion }: Props) {
  const { t } = useTranslation();
  const state = useServiceChangeRead(query);
  const { data, read, workspace, deployment } = state;
  if (!workspace || read.isError || !state.scope) return <span>{t('services.changes.unavailable')}</span>;
  if (!data || read.isFetching) return <span role="status">{t('services.state.loading')}</span>;
  if (!deployment)
    return (
      <span>{t(data.state === 'ambiguous' ? 'services.changes.chooseHint' : 'services.changes.unboundHint')}</span>
    );
  const rows = releases(data);
  const selected = selectRelease(rows, query.anchor ?? data.end, undefined, data.truncated);
  const source = releaseSource(data, rows, selected);
  return (
    <ResolvedRelease
      query={deployment}
      origin={origin}
      errorVersion={errorVersion}
      traffic={alertTraffic(data, rows, selected, source)}
      selected={selected}
      metrics={source.kind === 'ambiguous' ? undefined : metricTarget({ query: deployment, origin }, selected, data)}
      after={rollbackPair(data, rows, selected)?.after}
      reason={selectionMessage(rows, query.anchor)}
      source={source}
      entityId={data.entityId ?? undefined}
      workspace={workspace}
    />
  );
}

function ResolvedRelease({
  query,
  origin,
  errorVersion,
  traffic,
  selected,
  metrics,
  source,
  after,
  reason,
  entityId,
  workspace
}: Props & {
  traffic: ReturnType<typeof alertTraffic>;
  metrics: ReturnType<typeof metricTarget>;
  selected: ReturnType<typeof selectRelease>;
  reason: string;
  source: ReturnType<typeof releaseSource>;
  entityId: string | undefined;
  after: Phase | undefined;
  workspace: string;
}) {
  const evidence = usePhaseEvidence(after);
  const settings = useReleaseSettings(workspace, source, entityId, selected?.event?.pipelineId);
  const scope = serviceProviderScope({ query });
  const insights = useTraceInsights(scope, workspace);
  const findings = insights.kind === 'ready' ? insights.data.findings : [];
  const finding = versionFindings(findings, selected)[0];
  const other = finding?.kind === 'ERROR_RATE' ? undefined : windowFailure(findings, selected);
  const loading = insights.kind === 'loading' || settings.isFetching;
  return (
    <AlertReleaseSummary
      {...{ query, selected, source, metrics, origin }}
      after={after && { ...after, evidence }}
      settings={settings.data}
      reason={reason}
      finding={finding}
      other={other}
      traffic={traffic}
      inspect={inspectionTarget({ query, origin, errorVersion }, selected, source, finding)}
      failedTrace={failedTraceTarget(query, other ?? finding, origin, loading ? undefined : traffic?.sample)}
      loading={loading}
    />
  );
}

function useReleaseSettings(
  workspace: string,
  source: ReturnType<typeof releaseSource>,
  entityId?: string,
  pipeline?: string | null
) {
  const linkable = !!pipeline || (source.kind !== 'ambiguous' && !!source.code?.repositoryUrl);
  const read = useDeliverySettings(workspace, linkable ? entityId : undefined);
  return { isFetching: read.isFetching, data: linkable && !read.isError && !read.isFetching ? read.data : undefined };
}

function metricTarget(scope: Props, selected: Release | undefined, data: ChangeContext) {
  if (!selected?.event || data.truncated || data.telemetry !== 'ready') return;
  const observed = data.versions.find(item => item.version === selected.version);
  if (!observed?.signals.includes('metrics') || observed.lastSeen < selected.time) return;
  return releaseTarget(scope, selected, { insightSource: 'infrastructure' });
}

function inspectionTarget(
  { query, origin, errorVersion }: Props,
  selected: ReturnType<typeof selectRelease>,
  source: ReturnType<typeof releaseSource>,
  finding: ServiceInsight | undefined
) {
  if (!selected || !source.signals?.includes('logs')) return;
  const hasError =
    (errorVersion && errorVersion === selected.version) ||
    (finding?.kind === 'ERROR_RATE' && finding.cohort.errors > 0);
  if (!hasError) return;
  return releaseTarget({ query, origin }, selected, { inspect: 'commit' });
}

function releaseTarget(
  { query, origin }: Props,
  selected: Release,
  target: Pick<ServicesQuery, 'inspect' | 'insightSource'>
) {
  const to = buildServicesPath({ ...query, deploymentEvent: selected.key, ...target });
  return { to, state: serviceEntryState(to, origin.state ?? {}, origin.owner) };
}

function failedTraceTarget(
  query: ServicesQuery,
  finding: ServiceInsight | undefined,
  origin: ServiceLocation,
  sample: NonNullable<ReturnType<typeof alertTraffic>>['sample']
) {
  const row =
    finding?.kind === 'ERROR_RATE' && finding.cohort.errors ? { ...finding, sampleTime: finding.seenAt } : sample;
  const target = row && buildResourceSamplePath(query, row);
  return target ? serviceEvidenceTarget(target, query, origin) : undefined;
}
