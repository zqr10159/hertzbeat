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

import { ExportOutlined } from '@ant-design/icons';
import { Button, Drawer, Select } from 'antd';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTimeRange } from '@/shared/time';
import type { ServiceObservationScope } from '../model/service-trend';
import type { TopologyFailure } from '../model/topology-model';
import type { ServiceVersionComparison, VersionPair, VersionRevision } from '../model/service-version-comparison';
import { ServiceVersionEvidence } from './service-version-evidence';
import styles from './service-version-comparison.module.css';

type Props = {
  scope: ServiceObservationScope;
  changes?: {
    returnPath: string;
    diffUrl: string | undefined;
    baseline: VersionRevision | undefined;
    comparison: VersionRevision | undefined;
  };
  versions: string[];
  pair: VersionPair;
  data?: ServiceVersionComparison | undefined;
  failure?: TopologyFailure['kind'] | undefined;
  close: () => void;
  change: (pair: VersionPair) => void;
  retry: () => void;
};

function comparisonStatus({ data, failure, changes }: Props) {
  if (data && !failure) return 'serviceMap.noSamples';
  if (!changes) return 'topology.evidence.' + (failure ?? 'loading');
  return 'services.state.' + (failure === 'contract' ? 'invalid' : (failure ?? 'loading'));
}

export function ServiceVersionComparisonDrawer(props: Props) {
  const { t } = useTranslation();
  const { scope, versions, pair, data, failure, close, change, retry, changes } = props;
  return (
    <Drawer
      open
      onClose={close}
      width="min(1000px, 94vw)"
      title={
        <span className={styles.title}>
          {t('serviceMap.context.compareVersions')} · {scope.serviceName}
        </span>
      }
    >
      <div className={styles.scope}>
        <div className={styles.window}>
          <time>
            {formatShortLocalTimeRange(scope.window.from, scope.window.to, { date: true, timeZone: scope.zone })}
          </time>
          {changes && <GitDiff url={changes.diffUrl} />}
        </div>
        <div className={styles.versions}>
          <VersionChoice
            side="baseline"
            changes={changes}
            value={pair.baseline}
            versions={versions}
            change={baseline =>
              change({ baseline, comparison: baseline === pair.comparison ? pair.baseline : pair.comparison })
            }
          />
          <VersionChoice
            side="comparison"
            changes={changes}
            value={pair.comparison}
            versions={versions}
            change={comparison =>
              change({ baseline: comparison === pair.baseline ? pair.comparison : pair.baseline, comparison })
            }
          />
        </div>
      </div>
      {!failure && data?.totals.length ? (
        <ServiceVersionEvidence scope={scope} data={data} pair={pair} returnPath={changes?.returnPath} />
      ) : (
        <p role="status">{t(comparisonStatus(props))}</p>
      )}
      {failure && <Button onClick={retry}>{t('common.retry')}</Button>}
    </Drawer>
  );
}

function GitDiff({ url }: { url: string | undefined }) {
  const { t } = useTranslation();
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {t('serviceMap.context.viewGitDiff')} <ExportOutlined aria-hidden />
    </a>
  ) : (
    <span className={styles.gitHint}>{t('serviceMap.context.gitDiffUnavailable')}</span>
  );
}

function VersionChoice({
  side,
  changes,
  value,
  versions,
  change
}: {
  side: keyof VersionPair;
  changes: Props['changes'];
  value: string;
  versions: string[];
  change: (version: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const label = t(side === 'baseline' ? 'serviceMap.context.baselineVersion' : 'serviceMap.context.comparisonVersion');
  const select = (
    <Select
      {...(changes && { id })}
      aria-label={label}
      value={value}
      options={versions.map(version => ({ value: version, label: version }))}
      onChange={change}
      virtual={false}
      popupMatchSelectWidth={false}
      classNames={{ popup: { root: styles.versionMenu ?? '' } }}
    />
  );
  if (!changes) {
    return (
      <label className={styles.versionControl}>
        <span>{label}</span>
        {select}
      </label>
    );
  }
  const revision = changes[side];
  return (
    <div className={styles.versionControl} role="group" aria-label={label}>
      <div className={styles.versionHeading}>
        <label htmlFor={id}>{label}</label>
        {revision && (
          <a href={revision.commit} target="_blank" rel="noopener noreferrer">
            {revision.repository.replace(/^https:\/\//u, '')} · <code>{revision.sha.slice(0, 8)}</code>{' '}
            <ExportOutlined aria-hidden />
          </a>
        )}
      </div>
      {select}
    </div>
  );
}
