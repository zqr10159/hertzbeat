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

import { CopyOutlined, ExportOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEvidenceCopy } from './explore-evidence-copy';
import styles from './log-issue-suspect.module.css';

type Props = {
  children: ReactNode;
  open: boolean;
  onToggle: (open: boolean) => void;
};

export function LogIssueSuspectDisclosure({ children, open, onToggle }: Props) {
  const { t } = useTranslation();
  return (
    <details className={styles.suspect} open={open} onToggle={event => onToggle(event.currentTarget.open)}>
      <summary>{t('explore.logIssues.suspect.title')}</summary>
      {open && children}
    </details>
  );
}

export function CodeLink({
  href,
  label,
  children
}: {
  href?: string | undefined;
  label?: string;
  children: ReactNode;
}) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} aria-label={label} target="_blank" rel="noopener noreferrer">
      {children} <ExportOutlined aria-hidden />
    </a>
  );
}

export function CommitSha({ sha, label, href }: { sha: string; label: string; href?: string | undefined }) {
  return (
    <div className={styles.sha}>
      <CodeLink href={href}>
        <code dir="ltr">
          {sha.slice(0, sha.length / 2)}
          <wbr />
          {sha.slice(sha.length / 2)}
        </code>
      </CodeLink>
      <EvidenceCopy text={sha} label={label} />
    </div>
  );
}

export function EvidenceCopy({ text, label, showLabel }: { text: string; label: string; showLabel?: boolean }) {
  const { t } = useTranslation();
  const { copy, status, sequence } = useEvidenceCopy(text);
  return (
    <>
      <Button
        type="text"
        size="small"
        icon={<CopyOutlined />}
        title={label}
        aria-label={label}
        onClick={() => void copy()}
      >
        {showLabel && label}
      </Button>
      <span role="status" aria-atomic="true">
        {status !== 'idle' && <span key={sequence}>{t('explore.logFieldMenu.' + status)}</span>}
      </span>
    </>
  );
}

export function NearbyCommits({ commits }: { commits: readonly string[] }) {
  const { t } = useTranslation();
  if (!commits.length) return null;
  return (
    <details className={styles.nearby}>
      <summary>{t('explore.logIssues.suspect.nearby')}</summary>
      {commits.map(sha => (
        <CommitSha key={sha} sha={sha} label={t('explore.logIssues.suspect.copyNearby', { sha: sha.slice(0, 12) })} />
      ))}
    </details>
  );
}

export function AttributionNotice({
  message,
  unconfigured,
  retry,
  children
}: {
  message: string;
  unconfigured: boolean;
  retry: (() => void) | undefined;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.notice}>
      <strong role="status">{message}</strong>
      {unconfigured && (
        <p>
          {t('explore.logIssues.suspect.configure')} <code>hertzbeat.logs.suspect-commits.repositories</code>
        </p>
      )}
      <p>{t('explore.logIssues.suspect.fallback')}</p>
      {children}
      {retry && (
        <Button size="small" onClick={retry}>
          {t('common.retry')}
        </Button>
      )}
    </div>
  );
}
