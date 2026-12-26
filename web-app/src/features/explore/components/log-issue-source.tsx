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
import type { IssueSourceLinks, IssueSourceResolver } from '@/features/services';
import { CodeLink, CommitSha, EvidenceCopy } from './log-issue-suspect';
import styles from './log-issue-suspect.module.css';

type LineEvidence = Parameters<IssueSourceResolver>[0] & { authored: string };

export function LineComparison({
  current,
  attribution
}: {
  current: LineEvidence;
  attribution: NonNullable<IssueSourceLinks['attribution']>;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.verdict}>
      <strong>{t('explore.logIssues.suspect.' + attribution.state)}</strong>
      <span>
        <bdi>{attribution.baselineVersion}</bdi> → <bdi>{current.release}</bdi>
      </span>
      <p>{t('explore.logIssues.suspect.verify')}</p>
      <EvidenceCopy
        label={t('explore.logIssues.suspect.copyDiff')}
        text={'git diff ' + attribution.baselineRevision + ' ' + current.revision}
        showLabel
      />
    </div>
  );
}

export function SourceDetails({
  evidence,
  links,
  timeZone
}: {
  evidence: LineEvidence;
  links: IssueSourceLinks | undefined;
  timeZone: string | undefined;
}) {
  const { t } = useTranslation();
  const options = { date: true, year: true, timeZone };
  const filenameStart = evidence.path.lastIndexOf('/') + 1;
  return (
    <>
      {links?.repository && (
        <>
          <dt>{t('services.changes.repository')}</dt>
          <dd>
            <CodeLink href={links.repository}>{links.repository.replace(/^https:\/\//u, '')}</CodeLink>
          </dd>
        </>
      )}
      <dt>{t('explore.logIssues.suspect.location')}</dt>
      <dd className={styles.sha}>
        <CodeLink href={links?.line} label={`${evidence.path}:${evidence.line}`}>
          <code dir="ltr" className={styles.location}>
            {evidence.path.slice(0, filenameStart)}
            <strong>
              {evidence.path.slice(filenameStart)}:{evidence.line}
            </strong>
          </code>
        </CodeLink>
        <EvidenceCopy text={evidence.path + ':' + evidence.line} label={t('explore.logIssues.suspect.copyLocation')} />
      </dd>
      <dt>{t('explore.logIssues.suspect.lineOwner')}</dt>
      <dd>
        <CommitSha href={links?.candidate} sha={evidence.commit} label={t('explore.logIssues.suspect.copyCandidate')} />
        <time dateTime={evidence.authored}>{formatShortLocalTime(Date.parse(evidence.authored), options)}</time>
      </dd>
      {!links?.attribution && (
        <>
          <dt>{t('explore.logIssues.suspect.release')}</dt>
          <dd>
            <bdi>{evidence.release}</bdi>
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
    </>
  );
}
