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
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IssueFilters, LogIssue } from '../model/log-error-issues';
import { useLogErrorIssues } from '../controller/use-log-error-issues';
import type { IssueRequest } from '../controller/log-issue-request';
import { LogIssueTable } from '../components/log-issue-table';
import { LogIssueMonitorAction } from './log-issue-monitor-action';
import { LogIssueFilters } from '../components/log-issue-filters';
import { PatternPager } from '../components/log-pattern-controls';
import { LogIssueMembers } from './log-issue-members';
import type { IssueSourceResolver } from '@/features/services';
import type { LogExploreQuery } from '../model/explore-query';

type Props = {
  request: IssueRequest;
  query: LogExploreQuery;
  release?: string | undefined;
  sourceFor?: IssueSourceResolver | undefined;
  inspectCommit: boolean;
  onDismiss?: (() => void) | undefined;
};
const initial: IssueFilters = { order: 'users', release: '', filter: '' };
export function IssueList({ request, query, release = '', sourceFor, inspectCommit, onDismiss }: Props) {
  const [filters, setFilters] = useState({ ...initial, release }),
    [page, setPage] = useState(0);
  const [choice, setSelected] = useState<ReturnType<typeof selectIssue> | null>();
  const results = useRef<HTMLDivElement>(null);
  const read = useLogErrorIssues(request, filters, page);
  const only = inspectCommit && release && choice === undefined ? singleIssue(read) : undefined;
  const selected = only ?? choice?.issue;
  const focusFirst = () => results.current?.querySelector<HTMLButtonElement>('tbody button')?.focus();
  return (
    <>
      <LogIssueMonitorAction scope={request.scope} filters={filters} />
      <LogIssueFilters
        filters={filters}
        onApply={v => {
          setPage(0);
          setSelected(null);
          setFilters(v);
        }}
      />
      <div ref={results}>
        <IssueResults
          {...{ read, page, inspectCommit }}
          selectedId={selected?.id}
          setPage={next => {
            setSelected(null);
            setPage(next);
          }}
          zone={query.timeZone}
          select={(issue, trigger) => setSelected(selectIssue(issue, trigger))}
        />
      </div>
      {selected && (
        <LogIssueMembers
          key={selected.id}
          issue={selected}
          {...{ request, filters, query, sourceFor, inspectCommit }}
          close={() => {
            setSelected(null);
            onDismiss?.();
            requestAnimationFrame(choice?.restoreFocus ?? focusFirst);
          }}
        />
      )}
    </>
  );
}

function singleIssue(read: ReturnType<typeof useLogErrorIssues>) {
  if (read.isFetching || read.isError || read.data?.state !== 'ready') return;
  const { matchedIssues, items, ungrouped } = read.data;
  if (matchedIssues === 1 && ungrouped === 0 && items[0]?.occurrences) return items[0];
}

type ResultsProps = {
  read: ReturnType<typeof useLogErrorIssues>;
  page: number;
  setPage: (page: number) => void;
  inspectCommit: boolean;
  selectedId: string | undefined;
  zone: string | undefined;
  select: (issue: LogIssue, trigger: HTMLElement) => void;
};

function IssueResults({ read, page, setPage, inspectCommit, selectedId, zone, select }: ResultsProps) {
  const { t } = useTranslation();
  if (read.isFetching || read.isPending) return <p role="status">{t('common.loading')}</p>;
  if (read.isError)
    return (
      <p role="status">
        {t('explore.logIssues.failed')} <Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>
      </p>
    );
  const data = read.data;
  if (data.state !== 'ready') return <p role="status">{t('explore.logIssues.budget')}</p>;
  return (
    <>
      <p>
        {t('explore.logIssues.coverage', {
          errors: data.errors,
          ungrouped: data.ungrouped,
          issues: data.matchedIssues
        })}
        {inspectCommit && !selectedId && (
          <>
            {' '}
            · {t(data.items.length ? 'explore.logIssues.suspect.chooseIssue' : 'explore.logIssues.suspect.noMatches')}
          </>
        )}
      </p>
      {data.items.length > 0 && <LogIssueTable items={data.items} {...{ zone, select, selectedId }} />}
      <PatternPager page={page} size={20} total={data.matchedIssues} onPage={setPage} t={t} />
    </>
  );
}

function selectIssue(issue: LogIssue, trigger: HTMLElement) {
  const summary = trigger.closest('details')?.querySelector('summary');
  return { issue, restoreFocus: () => (trigger.isConnected ? trigger : summary)?.focus() };
}
