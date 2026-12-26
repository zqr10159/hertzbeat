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

export type VersionPair = { baseline: string; comparison: string };
export type VersionRevision = { repository: string; commit: string; sha: string };
type VersionRequests = { version: string; requests: number; errors: number };
type VersionLatency = VersionRequests & { latencyP95Ms: number | null };
export type VersionMetrics = Omit<VersionLatency, 'version'>;
type VersionEndpoint = VersionLatency & { name: string };
export type VersionError = {
  version: string;
  name: string;
  requests: number;
  traceId: string;
  spanId: string;
  seenAt: number;
};
export type ServiceVersionComparison = {
  totals: VersionLatency[];
  traffic: (VersionRequests & { start: number })[];
  endpoints: VersionEndpoint[];
  errorTypes: VersionError[];
  endpointTotal: number;
  errorTypeTotal: number;
};

export function comparableVersions(versions: string[]) {
  return [...new Set(versions)].filter(version => {
    if (version.length > 128 || !version.trim()) return false;
    return Array.from(version).every(character => {
      const code = character.charCodeAt(0);
      return code > 31 && (code < 127 || code > 159);
    });
  });
}

/** Observed versions arrive in descending order of last observation. */
export function initialVersionPair(
  versions: string[],
  selectedVersion?: string,
  baselineVersion?: string
): VersionPair | undefined {
  const index = selectedVersion ? Math.max(0, versions.indexOf(selectedVersion)) : 0;
  const comparison = versions[index];
  const baseline =
    baselineVersion && baselineVersion !== comparison && versions.includes(baselineVersion)
      ? baselineVersion
      : (versions[index + 1] ?? versions[0]);
  if (baseline && comparison && baseline !== comparison) return { baseline, comparison };
}

export function versionGitUrl(value: string | undefined) {
  if (!value?.startsWith('https://') || /[\\\s?#]|\p{Cc}/u.test(value) || !URL.canParse(value)) return;
  const url = new URL(value);
  if (!url.username && !url.password) return url.href;
}

export function versionRevision(value: VersionRevision | undefined): VersionRevision | undefined {
  if (!value || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(value.sha)) return;
  const repository = versionGitUrl(value.repository);
  const commit = versionGitUrl(value.commit);
  if (!repository || !commit || !commit.startsWith(repository + '/') || !commit.endsWith('/' + value.sha)) return;
  return { repository, commit, sha: value.sha };
}

export function versionMeasures(row?: VersionLatency) {
  if (row) return { ...row, rate: row.errors / row.requests };
}

export function versionChanges(baseline?: VersionLatency, comparison?: VersionLatency) {
  if (!baseline || !comparison) return;
  return {
    requests: comparison.requests - baseline.requests,
    errors: comparison.errors - baseline.errors,
    rate: comparison.errors / comparison.requests - baseline.errors / baseline.requests,
    latencyP95Ms:
      baseline.latencyP95Ms === null || comparison.latencyP95Ms === null
        ? null
        : comparison.latencyP95Ms - baseline.latencyP95Ms
  };
}

export function pairVersionEvidence<T extends { name: string; version: string }>(items: T[], pair: VersionPair) {
  const groups = new Map<string, { name: string; baseline?: T; comparison?: T }>();
  for (const item of items) {
    const group = groups.get(item.name) ?? { name: item.name };
    const side = item.version === pair.baseline ? 'baseline' : 'comparison';
    group[side] = item;
    groups.set(item.name, group);
  }
  return [...groups.values()];
}
