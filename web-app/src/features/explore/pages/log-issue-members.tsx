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
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LogIssueSampleLink } from './log-issue-sample-link';
import {
  issueTitle,
  formatIssueTime,
  type IssueFilters,
  type LogIssue,
  type IssueSample
} from '../model/log-error-issues';
import { useLogIssueMembers } from '../controller/use-log-error-issues';
import { useLogIssueSuspect } from '../controller/use-log-issue-suspect';
import type { IssueRequest } from '../controller/log-issue-request';
import type { IssueSourceResolver } from '@/features/services';
import type { LogExploreQuery } from '../model/explore-query';
import { PatternPager } from '../components/log-pattern-controls';
import { TransactionRailFrame } from '../components/explore-log-transaction-frame';
import { LogIssueSuspectDisclosure } from '../components/log-issue-suspect';
import styles from '../components/log-issues.module.css';

import { LogIssueSuspect } from './log-issue-suspect';
import { LogIssueTriage } from './log-issue-triage';

type Props = {
  issue: LogIssue;
  request: IssueRequest;
  filters: IssueFilters;
  query: LogExploreQuery;
  sourceFor?: IssueSourceResolver | undefined;
  inspectCommit?: boolean | undefined;
  close: () => void;
};

export function LogIssueMembers({ issue, request, filters, query, sourceFor, inspectCommit, close }: Props) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const [inspect, setInspect] = useState(inspectCommit === true);
  const suspect = useLogIssueSuspect(issue.id, request, inspect);
  const read = useLogIssueMembers(request, filters, page, issue.id);
  const data = read.isFetching || read.isError ? undefined : read.data;
  return (
    <TransactionRailFrame label={t('explore.logIssues.samples')} onClose={close}>
      <IssueHeader issue={issue} close={close} />
      <LogIssueSuspectDisclosure open={inspect} onToggle={setInspect}>
        <LogIssueSuspect
          firstNs={issue.firstNs}
          release={filters.release}
          sourceFor={sourceFor}
          read={suspect}
          query={query}
          samples={data?.items}
        />
      </LogIssueSuspectDisclosure>
      <LogIssueTriage id={issue.id} request={request} zone={query.timeZone} />
      {read.isError && (
        <p role="status">
          {t('explore.logIssues.failed')} <Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>
        </p>
      )}
      {read.isFetching && <p role="status">{t('common.loading')}</p>}
      {data &&
        (data.state === 'ready' ? (
          <>
            <p>{t('explore.logIssues.sampleCount', { count: data.occurrences })}</p>
            <MemberList rows={data.items} {...{ query, issue }} />
            <PatternPager page={page} size={5} total={data.occurrences} onPage={setPage} t={t} />
          </>
        ) : (
          <p role="status">{t(data.state === 'missing' ? 'explore.logIssues.missing' : 'explore.logIssues.budget')}</p>
        ))}
      <p className={styles.detailText}>
        {t('explore.logIssues.issueId')} <code>{issue.id}</code>
      </p>
    </TransactionRailFrame>
  );
}

function IssueHeader({ issue, close }: Pick<Props, 'issue' | 'close'>) {
  const { t } = useTranslation();
  const title = issueTitle(issue);
  return (
    <>
      <header>
        <h2 className={styles.detailText} title={title}>
          {title}
        </h2>
        <Button className={styles.railClose ?? ''} onClick={close}>
          {t('common.close')}
        </Button>
      </header>
      <p className={styles.context}>
        {issue.service !== title && <bdi>{issue.service}</bdi>}
        {issue.type && issue.type !== title && <bdi>{issue.type}</bdi>}
        {issue.frame && <bdi>{issue.frame}</bdi>}
      </p>
      {issue.explicitFingerprint !== null && (
        <p className={styles.detailText}>
          {t('explore.logIssues.custom')} <code>{JSON.stringify(issue.explicitFingerprint)}</code>
        </p>
      )}
    </>
  );
}

function MemberList({ rows, query, issue }: { rows: IssueSample[]; query: LogExploreQuery; issue: LogIssue }) {
  const { t } = useTranslation();
  const samples = rows.map(row => ({ ...row, time: formatIssueTime(row.nanos, query.timeZone) }));
  return (
    <ul className={styles.samples} aria-label={t('explore.logIssues.samples')}>
      {samples.map((row, index) => (
        <li key={index}>
          {row.destination === 'ready' && row.uid ? (
            <LogIssueSampleLink
              query={query}
              uid={row.uid}
              nanos={row.nanos}
              time={row.time}
              showUid={samples.some(other => other.time === row.time && other.uid !== row.uid)}
            />
          ) : (
            <>
              <span>{row.time}</span>
              <span>
                {t(row.destination === 'unavailable' ? 'explore.logIssues.failed' : 'explore.logIssues.unresolved')}
              </span>
            </>
          )}
          <bdi>{row.release || '—'}</bdi>
          {row.message && row.message !== issueTitle(issue) && <span>{row.message}</span>}
        </li>
      ))}
    </ul>
  );
}
