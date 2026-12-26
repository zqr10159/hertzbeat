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

import { Button } from 'antd';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ServiceVersionComparisonDrawer } from '../components/service-version-comparison';
import { useServiceVersionComparison } from '../controller/use-service-version-comparison';
import {
  comparableVersions,
  versionGitUrl,
  versionRevision,
  type VersionRevision
} from '../model/service-version-comparison';

type Props = {
  serviceName: string;
  serviceNamespace?: string | undefined;
  environment?: string | undefined;
  start: number;
  end: number;
  timeZone: string;
  versions: string[];
  selectedVersion?: string | undefined;
  baselineVersion?: string | undefined;
  revisionFor?: ((version: string) => VersionRevision | undefined) | undefined;
  diff?: ((baseline: string, comparison: string) => string | undefined) | undefined;
  returnPath: string;
};

export function ServiceVersionCompareAction(props: Props) {
  const { t } = useTranslation();
  const { serviceName, serviceNamespace, environment, start, end, timeZone, selectedVersion, returnPath, diff } = props;
  const scope = { serviceName, serviceNamespace, environment, window: { from: start, to: end }, zone: timeZone };
  const versions = comparableVersions(props.versions);
  const trigger = useRef<HTMLButtonElement>(null);
  const { open, close, pair, ...comparison } = useServiceVersionComparison(
    scope,
    versions,
    selectedVersion,
    props.baselineVersion
  );
  return (
    <>
      <Button
        ref={trigger}
        type="primary"
        disabled={versions.length < 2}
        title={versions.length < 2 ? t('serviceMap.context.needTwoVersions') : undefined}
        onClick={open}
      >
        {t('serviceMap.context.compareVersions')}
      </Button>
      {pair && (
        <ServiceVersionComparisonDrawer
          {...comparison}
          close={() => {
            close();
            trigger.current?.focus();
          }}
          scope={scope}
          versions={versions}
          pair={pair}
          changes={{
            returnPath,
            diffUrl: versionGitUrl(diff?.(pair.baseline, pair.comparison)),
            baseline: versionRevision(props.revisionFor?.(pair.baseline)),
            comparison: versionRevision(props.revisionFor?.(pair.comparison))
          }}
        />
      )}
    </>
  );
}
