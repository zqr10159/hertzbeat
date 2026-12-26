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

import { normalizeDeliveryUrl } from '@/shared/service-catalog/delivery-url';
import type { DeliverySettings } from './delivery-settings';
import { candidateRevisions, type DeploymentEvent, type ObservedRelease, type Release } from './service-changes';

function safeBase(value?: string | null) {
  return value && value === value.trim() ? normalizeDeliveryUrl(value) : undefined;
}

function gitLocation(event: Pick<DeploymentEvent, 'repositoryUrl'>, settings: DeliverySettings) {
  const url = safeBase(event.repositoryUrl)?.replace(/\.git$/u, '');
  if (!url) return;
  const locations = settings.locations.filter(
    location => safeBase(location.repositoryUrl)?.replace(/\.git$/u, '') === url
  );
  const first = locations[0];
  if (!first || locations.some(location => location.provider !== first.provider)) return;
  const gitlab = first.provider === 'gitlab';
  return { url, gitlab, base: url + (gitlab ? '/-' : '') };
}

function runLink(base: string | undefined, value?: string | null) {
  const target = safeBase(value);
  if (base && target && (target === base || target.startsWith(base + '/'))) return target;
}

export function deliveryLinks(event: Partial<DeploymentEvent> | undefined, settings: DeliverySettings | undefined) {
  if (!event || !settings) return {};
  const git = gitLocation(event, settings);
  const pipeline = settings.pipelines.find(item => item.id === event.pipelineId);
  const base = safeBase(pipeline?.url);
  return {
    repository: git?.url,
    commit:
      git && event.commitSha && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(event.commitSha)
        ? git.base + '/commit/' + event.commitSha
        : undefined,
    request:
      git && event.pullRequest && /^[1-9][0-9]*$/u.test(event.pullRequest)
        ? git.base + (git.gitlab ? '/merge_requests/' : '/pull/') + event.pullRequest
        : undefined,
    run: runLink(base, event.runUrl),
    job: runLink(base, event.jobUrl),
    deployment: runLink(base, event.deploymentUrl)
  };
}

type IssueLocation = { release: string; revision: string; commit: string; path: string; line: number };
export type IssueSourceLinks = {
  repository: string;
  deployment: string;
  candidate: string;
  line: string;
  comparison?: { baseline: string; href: string };
};
export type IssueSourceResolver = (location: IssueLocation) => IssueSourceLinks | undefined;

export function sourceLinks(
  location: IssueLocation,
  repositoryUrl: string,
  settings: DeliverySettings
): IssueSourceLinks | undefined {
  const { path, line, revision, commit } = location;
  if (!Number.isSafeInteger(line) || line < 1 || path.length > 1024 || /[\\\p{Cc}\p{Cs}]/u.test(path)) return;
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part === '.git')) return;
  const git = gitLocation({ repositoryUrl }, settings);
  const deployment = deliveryLinks({ repositoryUrl, commitSha: revision }, settings).commit;
  const candidate = deliveryLinks({ repositoryUrl, commitSha: commit }, settings).commit;
  if (!git || !deployment || !candidate) return;
  // The stack names a location in the deployed tree. Blame can follow renames to an older path.
  const file = git.base + '/blob/' + revision + '/' + parts.map(encodeURIComponent).join('/');
  return { repository: git.url, deployment, candidate, line: file + '#L' + line };
}

export function versionDiff(
  rows: Release[],
  settings: DeliverySettings | undefined,
  baseline: string,
  comparison: string,
  observations: ObservedRelease[]
) {
  if (!settings || baseline === comparison) return;
  const left = candidateRevisions(rows, baseline, observations);
  const right = candidateRevisions(rows, comparison, observations);
  const before = left[0],
    after = right[0];
  if (left.length !== 1 || right.length !== 1 || !before || !after || before.commitSha === after.commitSha) return;
  const from = deliveryLinks(before, settings),
    to = deliveryLinks(after, settings);
  if (!from.commit || !to.commit || from.repository !== to.repository) return;
  // Compare the deployed trees directly. A merge-base diff can be empty after a rollback.
  return gitLocation(before, settings)!.base + '/compare/' + before.commitSha + '..' + after.commitSha;
}
