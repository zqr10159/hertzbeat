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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import { LogIssueSampleLink } from './log-issue-sample-link';
import type { IssueSourceResolver, IssueSourceLinks } from '@/features/services';
import { SourceDetails } from '../components/log-issue-source';
import { AttributionNotice, CodeLink, NearbyCommits, ReleaseCommits } from '../components/log-issue-suspect';
import type { useLogIssueSuspect, MatchedCommit } from '../controller/use-log-issue-suspect';
import type { LogExploreQuery } from '../model/explore-query';
import { suspectKey, type IssueSample } from '../model/log-error-issues';
import styles from '../components/log-issue-suspect.module.css';

export function LogIssueSuspect({
  read,
  query,
  sourceFor,
  firstNs,
  release,
  samples
}: {
  read: ReturnType<typeof useLogIssueSuspect>;
  query: LogExploreQuery;
  firstNs: string | null;
  release: string;
  sourceFor?: IssueSourceResolver | undefined;
  samples: IssueSample[] | undefined;
}) {
  const { t } = useTranslation();
  if (read.isFetching || read.isPending) return <p role="status">{t('common.loading')}</p>;
  if (!read.isError && read.data.state === 'matched') {
    const links = issueLinks(read.data, firstNs, release, sourceFor);
    return <CommitEvidence evidence={read.data} query={query} links={links} />;
  }
  const state = read.isError ? 'failed' : read.data.state;
  const sample = samples?.find(isAvailableSample);
  return (
    <AttributionNotice
      message={t(suspectKey(state))}
      unconfigured={state === 'unconfigured'}
      retry={['failed', 'unavailable'].includes(state) ? () => void read.refetch() : undefined}
    >
      {sample?.uid && (
        <LogIssueSampleLink
          query={query}
          uid={sample.uid}
          nanos={sample.nanos}
          label={
            sample.release?.trim()
              ? t(suspectKey('windowSample'), { release: sample.release })
              : t(suspectKey('viewSample'))
          }
        />
      )}
    </AttributionNotice>
  );
}

function issueLinks(evidence: MatchedCommit, first: string | null, release: string, resolve?: IssueSourceResolver) {
  if (first === evidence.firstNs) return resolve?.(evidence);
  // The list is filtered to the window. Only the service can verify that both errors belong to one deployment.
  if (first && evidence.comparison && evidence.release === release)
    return resolve?.({ ...evidence, windowFirstNs: first });
}

function isAvailableSample(row: IssueSample) {
  return row.destination === 'ready' && row.uid;
}

function EvidenceScope({ links }: { links: IssueSourceLinks | undefined }) {
  const { t } = useTranslation();
  if (!links) return <p className={styles.hint}>{t(suspectKey('scope'))}</p>;
  if (!links.beforeWindow) return null;
  const { expand } = links.beforeWindow;
  return (
    <p className={styles.hint}>
      {t(suspectKey('beforeWindow'))}{' '}
      {expand && (
        <Button type="link" size="small" onClick={expand}>
          {t(suspectKey('expandRelease'))}
        </Button>
      )}
    </p>
  );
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
  const range = links?.attribution?.range;
  const peers = [evidence.commit, evidence.revision, ...(range?.commits.map(item => item.sha) ?? evidence.nearby)];
  return (
    <>
      <EvidenceScope links={links} />
      <dl className={styles.evidence}>
        <SourceDetails {...{ evidence, links, peers }} timeZone={query.timeZone} />
        <FirstSample evidence={evidence} query={query} />
        {links?.repository && (
          <>
            <dt>{t('services.changes.repository')}</dt>
            <dd>
              <CodeLink href={links.repository}>{links.repository.replace(/^https:\/\//u, '')}</CodeLink>
            </dd>
          </>
        )}
      </dl>
      {links && !links.attribution && !links.beforeWindow && (
        <p className={styles.hint}>{t(suspectKey('candidateHint'))}</p>
      )}
      {range ? (
        <ReleaseCommits range={range} candidate={evidence.commit} deployment={evidence.revision} />
      ) : (
        <NearbyCommits commits={evidence.nearby} peers={peers} />
      )}
    </>
  );
}

function FirstSample({ evidence, query }: { evidence: MatchedCommit; query: LogExploreQuery }) {
  const { t } = useTranslation();
  const options = { date: true, year: true, timeZone: query.timeZone, milliseconds: true };
  const first = Number(BigInt(evidence.firstNs) / 1_000_000n);
  return (
    <>
      <dt>{t(suspectKey('occurrence'))}</dt>
      <dd className={styles.sample}>
        <LogIssueSampleLink
          query={query}
          uid={evidence.uid}
          nanos={evidence.firstNs}
          label={t(suspectKey('viewSample'))}
        />
        <time dateTime={new Date(first).toISOString()}>{formatShortLocalTime(first, options)}</time>
      </dd>
    </>
  );
}
