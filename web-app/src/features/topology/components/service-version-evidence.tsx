/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { ArrowUpOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { ServiceObservationScope } from '../model/service-trend';
import {
  pairVersionEvidence,
  versionChanges,
  versionMeasures,
  type ServiceVersionComparison,
  type VersionError,
  type VersionMetrics,
  type VersionPair
} from '../model/service-version-comparison';
import { sampleWindow } from '../navigation/sample-window';
import { SampleTraceLink } from './sample-trace-link';
import { BucketChart } from './service-map-trend';
import { VersionComparisonTable } from './service-version-table';
import styles from './service-version-comparison.module.css';

type EvidenceProps = {
  scope: ServiceObservationScope;
  data: ServiceVersionComparison;
  pair: VersionPair;
  returnPath?: string | undefined;
};

export function ServiceVersionEvidence(props: EvidenceProps) {
  const hasFailureSamples = props.returnPath !== undefined && props.data.errorTypes.length > 0;
  return (
    <>
      <VersionTotals {...props} />
      {hasFailureSamples && <VersionErrors {...props} />}
      <VersionTraffic {...props} />
      <VersionEndpoints {...props} />
      {!hasFailureSamples && <VersionErrors {...props} />}
    </>
  );
}

function signedNumber(locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
}

function VersionTotals({ data, pair, returnPath }: EvidenceProps) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const signed = signedNumber(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 });
  const baseline = versionMeasures(data.totals.find(row => row.version === pair.baseline));
  const comparison = versionMeasures(data.totals.find(row => row.version === pair.comparison));
  const changes = versionChanges(baseline, comparison);
  const measures = [
    { name: 'requests', label: t('services.requests') },
    { name: 'errors', label: t('services.errorRequests') },
    { name: 'rate', label: t('services.errorRate') },
    { name: 'latencyP95Ms', label: t('services.latencyP95') }
  ] as const;
  function format(name: (typeof measures)[number]['name'], value: number | null | undefined, delta = false) {
    if (value == null) return;
    if (name === 'rate') {
      if (!delta) return percent.format(value);
      const points = signed.format(value * 100);
      const change = t('serviceMap.context.percentagePoints', { value: points });
      if (returnPath === undefined || value <= 0 || points === signed.format(0)) return change;
      return (
        <strong className={styles.rateIncrease}>
          <ArrowUpOutlined aria-label={t('serviceMap.context.errorRateIncreased')} />
          {change}
        </strong>
      );
    }
    return (delta ? signed : number).format(value) + (name === 'latencyP95Ms' ? ' ms' : '');
  }
  return (
    <VersionComparisonTable
      heading={t('serviceMap.context.versionTotals')}
      dimension={t('serviceMap.context.comparisonMeasure')}
      pair={pair}
      showChanges={returnPath !== undefined}
      rows={measures.map(({ name, label }) => ({
        name,
        label,
        baseline: format(name, baseline?.[name]),
        comparison: format(name, comparison?.[name]),
        change: format(name, changes?.[name], true)
      }))}
    />
  );
}

function VersionEndpoints({ data, pair, returnPath }: EvidenceProps) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const signed = signedNumber(i18n.language);
  function render(row: VersionMetrics | undefined, formatter = number) {
    if (!row) return;
    const latency = row.latencyP95Ms === null ? '—' : formatter.format(row.latencyP95Ms) + ' ms';
    return (
      <span className={styles.endpointValues}>
        <span>{t('serviceMap.context.versionEndpointRequests', { value: formatter.format(row.requests) })}</span>
        <span aria-hidden="true"> · </span>
        <span>{t('serviceMap.context.versionEndpointErrors', { value: formatter.format(row.errors) })}</span>
        <span aria-hidden="true"> · </span>
        <span>{t('serviceMap.context.versionEndpointLatency', { value: latency })}</span>
      </span>
    );
  }
  return (
    <VersionComparisonTable
      heading={t('serviceMap.context.endpointComparison')}
      dimension={t('serviceMap.resource')}
      pair={pair}
      showChanges={returnPath !== undefined}
      total={data.endpointTotal}
      rows={pairVersionEvidence(data.endpoints, pair).map(group => ({
        name: group.name,
        label: group.name || t('services.unnamedOperation'),
        baseline: render(group.baseline),
        comparison: render(group.comparison),
        change: render(versionChanges(group.baseline, group.comparison), signed)
      }))}
    />
  );
}

function VersionErrors({ scope, data, pair, returnPath }: EvidenceProps) {
  const { t, i18n } = useTranslation();
  const signed = signedNumber(i18n.language);
  const render = (sample?: VersionError) =>
    sample && <ErrorEvidence scope={scope} sample={sample} returnPath={returnPath} />;
  return (
    <VersionComparisonTable
      heading={t('serviceMap.context.errorTypeComparison')}
      dimension={t('serviceMap.context.errorType')}
      pair={pair}
      showChanges={returnPath !== undefined}
      total={data.errorTypeTotal}
      rows={pairVersionEvidence(data.errorTypes, pair).map(group => ({
        name: group.name,
        label: group.name || t('serviceMap.context.unclassifiedError'),
        baseline: render(group.baseline),
        comparison: render(group.comparison),
        change: group.baseline && group.comparison && signed.format(group.comparison.requests - group.baseline.requests)
      }))}
    />
  );
}

function VersionTraffic({ scope, data, pair }: EvidenceProps) {
  const { t } = useTranslation();
  const sharedMaximum = Math.max(0, ...data.traffic.map(bucket => bucket.requests));
  return (
    <section className={styles.section} aria-label={t('serviceMap.requestsErrors')}>
      <h3>{t('serviceMap.requestsErrors')}</h3>
      <div className={styles.traffic}>
        {[pair.baseline, pair.comparison].map(version => {
          const buckets = data.traffic
            .filter(bucket => bucket.version === version)
            .map(bucket => ({ ...bucket, latencyP95Ms: null }));
          return (
            <div key={version}>
              <strong>{version}</strong>
              {buckets.length ? (
                <BucketChart
                  measure="volume"
                  buckets={buckets}
                  window={scope.window}
                  zone={scope.zone}
                  scaleMaximum={sharedMaximum}
                  plotWidth={440}
                  wide
                />
              ) : (
                <p>{t('serviceMap.noSamples')}</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ErrorEvidence({
  scope,
  sample,
  returnPath
}: Pick<EvidenceProps, 'scope' | 'returnPath'> & { sample: VersionError }) {
  const { t, i18n } = useTranslation();
  return (
    <span className={styles.evidence}>
      <span>{sample.requests.toLocaleString(i18n.language)}</span>
      <SampleTraceLink
        traceId={sample.traceId}
        spanId={sample.spanId}
        window={sampleWindow(scope.window, sample.seenAt)}
        timeZone={scope.zone}
        servicesReturnTo={returnPath}
      >
        {returnPath === undefined ? undefined : sample.version + ' · ' + t('serviceMap.context.openFailedTrace')}
      </SampleTraceLink>
    </span>
  );
}
