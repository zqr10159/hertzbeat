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
import { formatShortLocalTime } from '@/shared/time';
import { LogIssueSampleLink } from './log-issue-sample-link';
import type { IssueSourceResolver, IssueSourceLinks } from '@/features/services';
import { AttributionNotice, CodeLink, CommitSha } from '../components/log-issue-suspect';
import type { useLogIssueSuspect, MatchedCommit } from '../controller/use-log-issue-suspect';
import type { LogExploreQuery } from '../model/explore-query';
import type { IssueSample } from '../model/log-error-issues';
import styles from '../components/log-issue-suspect.module.css';

export function LogIssueSuspect({
  read,
  query,
  sourceFor,
  firstNs,
  samples
}: {
  read: ReturnType<typeof useLogIssueSuspect>;
  query: LogExploreQuery;
  firstNs: string | null;
  sourceFor?: IssueSourceResolver | undefined;
  samples: IssueSample[] | undefined;
}) {
  const { t } = useTranslation();
  if (read.isFetching || read.isPending) return <p role="status">{t('common.loading')}</p>;
  if (!read.isError && read.data.state === 'matched') {
    // The server requires a unique occurrence at this nanosecond within the issue.
    const links = firstNs === read.data.firstNs ? sourceFor?.(read.data) : undefined;
    return <CommitEvidence evidence={read.data} query={query} links={links} />;
  }
  const state = read.isError ? 'failed' : read.data.state;
  const sample = samples?.find(isAvailableSample);
  return (
    <AttributionNotice
      message={t('explore.logIssues.suspect.' + state)}
      unconfigured={state === 'unconfigured'}
      retry={['failed', 'unavailable'].includes(state) ? () => void read.refetch() : undefined}
    >
      {sample?.uid && (
        <LogIssueSampleLink
          query={query}
          uid={sample.uid}
          nanos={sample.nanos}
          label={t('explore.logIssues.suspect.windowSample', { release: sample.release })}
        />
      )}
    </AttributionNotice>
  );
}

function isAvailableSample(row: IssueSample) {
  return row.destination === 'ready' && row.uid && row.release?.trim();
}

function CommitEvidence({
  evidence,
  query,
  links
}: {
  evidence: MatchedCommit;
  query: LogExploreQuery;
  links: IssueSourceLinks | undefined;
}) {
  const { t } = useTranslation();
  const options = { date: true, year: true, timeZone: query.timeZone };
  const first = Number(BigInt(evidence.firstNs) / 1_000_000n);
  return (
    <>
      {!links && <p className={styles.hint}>{t('explore.logIssues.suspect.scope')}</p>}
      <dl className={styles.evidence}>
        <dt>{t('explore.logIssues.suspect.occurrence')}</dt>
        <dd className={styles.sample}>
          <time dateTime={new Date(first).toISOString()}>
            {formatShortLocalTime(first, { ...options, milliseconds: true })}
          </time>
          <LogIssueSampleLink
            query={query}
            uid={evidence.uid}
            nanos={evidence.firstNs}
            label={t('explore.logIssues.suspect.viewSample')}
          />
        </dd>
        <dt>{t('explore.logIssues.suspect.release')}</dt>
        <dd>
          <bdi>{evidence.release}</bdi>
        </dd>
        <SourceDetails evidence={evidence} links={links} timeZone={query.timeZone} />
      </dl>
      <p className={styles.hint}>{t('explore.logIssues.suspect.candidateHint')}</p>
      {links?.comparison && (
        <CodeLink href={links.comparison.href}>
          {t('serviceMap.context.viewGitDiff')} · <bdi>{links.comparison.baseline}</bdi> → <bdi>{evidence.release}</bdi>
        </CodeLink>
      )}
      {evidence.nearby.length > 0 && (
        <details className={styles.nearby}>
          <summary>{t('explore.logIssues.suspect.nearby')}</summary>
          {evidence.nearby.map(sha => (
            <CommitSha
              key={sha}
              sha={sha}
              label={t('explore.logIssues.suspect.copyNearby', { sha: sha.slice(0, 12) })}
            />
          ))}
        </details>
      )}
    </>
  );
}

function SourceDetails({
  evidence,
  links,
  timeZone
}: {
  evidence: MatchedCommit;
  links: IssueSourceLinks | undefined;
  timeZone: string | undefined;
}) {
  const { t } = useTranslation();
  const options = { date: true, year: true, timeZone };
  const filenameStart = evidence.path.lastIndexOf('/') + 1;
  return (
    <>
      {links && (
        <>
          <dt>{t('services.changes.repository')}</dt>
          <dd>
            <CodeLink href={links.repository}>{links.repository.replace(/^https:\/\//u, '')}</CodeLink>
          </dd>
        </>
      )}
      <dt>{t('explore.logIssues.suspect.deployment')}</dt>
      <dd>
        <CommitSha
          href={links?.deployment}
          sha={evidence.revision}
          label={t('explore.logIssues.suspect.copyDeployment')}
        />
      </dd>
      <dt>{t('explore.logIssues.suspect.location')}</dt>
      <dd>
        <CodeLink href={links?.line} label={`${evidence.path}:${evidence.line}`}>
          <code dir="ltr" className={styles.location}>
            {evidence.path.slice(0, filenameStart)}
            <strong>
              {evidence.path.slice(filenameStart)}:{evidence.line}
            </strong>
          </code>
        </CodeLink>
      </dd>
      <dt>{t('explore.logIssues.suspect.lineOwner')}</dt>
      <dd>
        <CommitSha href={links?.candidate} sha={evidence.commit} label={t('explore.logIssues.suspect.copyCandidate')} />
        <time dateTime={evidence.authored}>{formatShortLocalTime(Date.parse(evidence.authored), options)}</time>
      </dd>
    </>
  );
}
