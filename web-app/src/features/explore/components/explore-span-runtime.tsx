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

import { CheckOutlined, CopyOutlined, ExportOutlined } from '@ant-design/icons';
import { Button, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { confirmedCommit, spanRuntime, type SpanRuntimeCommit } from '../model/trace-span-runtime';
import { useEvidenceCopy } from './explore-evidence-copy';
import styles from './explore-span-runtime.module.css';

type Props = {
  log?: boolean;
  resource: Record<string, string>;
  runtimeCommit: SpanRuntimeCommit | undefined;
};

export function RuntimeSummary({ resource, runtimeCommit, log }: Props) {
  const { t } = useTranslation();
  const runtime = spanRuntime(resource);
  if (!runtime) return null;
  const { version, repository, commitSha } = runtime;
  const link = confirmedCommit(runtime, runtimeCommit);
  const run = link && runtimeCommit?.run;
  return (
    <div
      className={styles.runtime}
      role="group"
      aria-label={t(log ? 'exploreInvestigation.logs.runtime' : 'exploreInvestigation.trace.runtime.title')}
    >
      {version && (
        <span className={styles.version}>
          {t('exploreInvestigation.trace.runtime.version')} <strong title={version}>{version}</strong>
        </span>
      )}
      {repository && (
        <span className={styles.repository} title={repository.url}>
          {repository.name}
        </span>
      )}
      {commitSha && <SpanRevision sha={commitSha} />}
      {link ? (
        <Typography.Link href={link} target="_blank" rel="noopener noreferrer">
          {t('exploreInvestigation.trace.runtime.openCommit')} <ExportOutlined aria-hidden />
        </Typography.Link>
      ) : (
        <CommitStatus state={runtimeCommit?.state} />
      )}
      {run && (
        <Typography.Link
          href={run.url}
          title={t('services.changes.pipeline')}
          target="_blank"
          rel="noopener noreferrer"
        >
          {run.label} <ExportOutlined aria-hidden />
        </Typography.Link>
      )}
    </div>
  );
}

function SpanRevision({ sha }: { sha: string }) {
  const { t } = useTranslation();
  const copy = useEvidenceCopy(sha);
  const label = t('exploreInvestigation.trace.runtime.copy');
  return (
    <span className={styles.revision}>
      <code title={sha}>{sha.slice(0, 8)}</code>
      <Button
        size="small"
        type="text"
        aria-label={label}
        title={label}
        onClick={() => void copy.copy()}
        icon={copy.status === 'copied' ? <CheckOutlined /> : <CopyOutlined />}
      />
      <span role="status" aria-atomic="true">
        {copy.status !== 'idle' && (
          <span key={copy.sequence}>
            {t(
              copy.status === 'copied'
                ? 'exploreInvestigation.trace.runtime.copied'
                : 'exploreInvestigation.trace.runtime.copyFailed'
            )}
          </span>
        )}
      </span>
    </span>
  );
}

function CommitStatus({ state }: { state: SpanRuntimeCommit['state'] | undefined }) {
  const { t } = useTranslation();
  if (!state || state === 'idle') return null;
  return (
    <span role="status">
      {t('exploreInvestigation.trace.runtime.' + (state === 'verified' ? 'unverified' : state))}
    </span>
  );
}
