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
import { repositoryLinks } from './repository-links';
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
  return repositoryLinks(url, first.provider);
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
    repository: git?.repository,
    commit: git?.commit(event.commitSha),
    request: git?.request(event.pullRequest),
    run: runLink(base, event.runUrl),
    job: runLink(base, event.jobUrl),
    deployment: runLink(base, event.deploymentUrl)
  };
}

export function unconfirmedPipeline(event: DeploymentEvent | undefined, links: ReturnType<typeof deliveryLinks>) {
  return (event?.runUrl && !links.run) || (event?.jobUrl && !links.job) || (event?.deploymentUrl && !links.deployment);
}

type LineAttribution = {
  baselineVersion: string;
  baselineRevision: string;
  state: 'changed' | 'existing' | 'unchanged';
};
type IssueLocation = { release: string; revision: string; commit: string; path: string; line: number };
export type IssueSourceLinks = {
  repository?: string;
  deployment?: string;
  candidate?: string;
  line?: string;
  attribution?: LineAttribution | undefined;
  comparison?: { baseline: string; href: string };
};
export type IssueOccurrence = IssueLocation & {
  firstNs: string;
  comparison?:
    | (LineAttribution & {
        repositoryUrl: string;
        source: string;
        eventId: string;
        baselineSource: string;
        baselineEventId: string;
      })
    | undefined;
};
export type IssueSourceResolver = (location: IssueOccurrence) => IssueSourceLinks | undefined;

export function sourceLinks(
  location: IssueLocation,
  repositoryUrl: string,
  settings: DeliverySettings
): IssueSourceLinks | undefined {
  const { path, line, revision, commit } = location;
  const git = gitLocation({ repositoryUrl }, settings);
  if (git?.rootOnly) return { repository: git.repository };
  const deployment = git?.commit(revision);
  const candidate = git?.commit(commit);
  // Blame can cross renames. The stack always describes the deployed tree.
  const target = git?.file(revision, path, line);
  if (git && deployment && candidate && target)
    return { repository: git.repository, deployment, candidate, line: target };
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
  if (left.length !== 1 || right.length !== 1 || !before || !after) return;
  const from = gitLocation(before, settings);
  const to = gitLocation(after, settings);
  if (!from || from.repository !== to?.repository || !before.commitSha || !after.commitSha) return;
  return from.compare(before.commitSha, after.commitSha);
}
