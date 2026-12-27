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

import type { ServiceInsight } from './service-insights';
import {
  candidateRevisions,
  matchesRevision,
  selectRelease,
  serviceTraffic,
  type ChangeContext,
  type DeploymentEvent,
  type ObservedRelease,
  type Release
} from './service-changes';
import {
  deliveryLinks,
  sourceLinks,
  versionDiff,
  type IssueOccurrence,
  type IssueSourceResolver
} from './delivery-links';
import type { DeliverySettings } from './delivery-settings';

type Code = Pick<DeploymentEvent, 'repositoryUrl' | 'commitSha'>;
type Source = {
  kind: 'matched' | 'runtime' | 'deployment' | 'ambiguous' | 'attempt' | 'partial' | 'missing';
  code?: Code | undefined;
  signals?: ObservedRelease['signals'];
  lastSeen?: number;
};

function incomplete(data: ChangeContext) {
  return data.truncated || data.telemetry !== 'ready';
}

function conflicts(rows: Release[], version: string, code: Code) {
  return rows.some(
    row =>
      row.status === 'SUCCESS' &&
      row.version === version &&
      row.event?.repositoryUrl &&
      row.event.repositoryUrl !== code.repositoryUrl
  );
}

export function releaseSource(data: ChangeContext, rows: Release[], selected: Release | undefined): Source {
  const code = selected?.event;
  if (!selected) return { kind: 'missing' };
  if (selected.status !== 'SUCCESS') return { kind: 'attempt', code };
  const version = selected.version;
  const candidates = candidateRevisions(rows, version, data.versions);
  if (candidates.length > 1 || (version && candidates[0] && conflicts(rows, version, candidates[0])))
    return { kind: 'ambiguous', code };
  if (incomplete(data)) return { kind: 'partial', code };
  return observedSource(data, selected, code);
}

// A commit may be deployed repeatedly. Its sample must belong to the selected interval.
function inDeployment(rows: Release[], selected: Release, time: number | undefined, end: number) {
  return time && time <= end && time > selected.time && selectRelease(rows, time)?.key === selected.key;
}

export function alertTraffic(
  data: ChangeContext,
  rows: Release[],
  selected: Release | undefined,
  source: Source,
  evidenceEnd: number
) {
  const total = serviceTraffic(data);
  const fallback = { counts: data.end === evidenceEnd ? total : undefined, sample: undefined };
  if (!selected || !source.signals?.includes('traces')) return fallback;
  const group = total?.groups?.find(
    row =>
      row.version === selected.version &&
      row.repositoryUrl === source.code?.repositoryUrl &&
      row.commitSha === source.code?.commitSha
  );
  const sample = group?.sample;
  if (!inDeployment(rows, selected, sample?.sampleTime, evidenceEnd)) return fallback;
  // The sample is timestamped, but its totals can include later requests on the same revision.
  return { sample, counts: (source.lastSeen ?? data.end) <= evidenceEnd ? group : undefined };
}

function observedSource(data: ChangeContext, selected: Release, code: Code | undefined): Source {
  const observation = data.versions.find(item => item.version === selected.version);
  const runtime = observation?.revisions[0];
  if (!runtime || !observation || observation.lastSeen < selected.time)
    return { kind: code?.commitSha ? 'deployment' : 'missing', code };
  const matched = code?.repositoryUrl === runtime.repositoryUrl && code.commitSha === runtime.commitSha;
  return {
    kind: matched ? 'matched' : 'runtime',
    code: runtime,
    signals: runtime.signals,
    lastSeen: observation.lastSeen
  };
}

function priorVersion(rows: Release[], selected: Release | undefined) {
  if (!selected?.version || selected.status !== 'SUCCESS') return;
  const earlier = rows.filter(row => row.status === 'SUCCESS' && row.time < selected.time);
  const prior = earlier.find(row => row.version !== selected.version);
  if (!prior || earlier.some(row => row.time === prior.time && row.key !== prior.key)) return;
  return prior.version ?? undefined;
}

function matchesOccurrence(event: DeploymentEvent, evidence: IssueOccurrence) {
  const pair = evidence.comparison;
  return (
    !!pair &&
    !event.rollback &&
    matchesRevision(event, {
      source: pair.source,
      eventId: pair.eventId,
      repositoryUrl: pair.repositoryUrl,
      version: evidence.release,
      commitSha: evidence.revision
    })
  );
}

function confirmedLine(evidence: IssueOccurrence, rows: Release[], selected: Release, first: number) {
  const pair = evidence.comparison;
  if (!pair) return;
  const current = selectRelease(rows, first);
  if (current?.key !== selected.key || !current.event || !matchesOccurrence(current.event, evidence)) return;
  const before = selectRelease(rows, current.time - 1)?.event;
  if (!before || before.rollback) return;
  const { repositoryUrl, baselineSource, baselineEventId, baselineRevision, baselineVersion, state } = pair;
  if (
    baselineRevision === evidence.revision ||
    !matchesRevision(before, {
      source: baselineSource,
      eventId: baselineEventId,
      repositoryUrl,
      version: baselineVersion,
      commitSha: baselineRevision
    })
  )
    return;
  return { state, baselineVersion, baselineRevision, range: pair.range };
}

function observedCode(data: ChangeContext, rows: Release[], version: string) {
  if (incomplete(data)) return;
  const candidates = candidateRevisions(rows, version, data.versions);
  const code = candidates[0];
  if (candidates.length !== 1 || !code?.commitSha || conflicts(rows, version, code)) return;
  return code;
}

function occurrenceTime(selected: Release, rows: Release[], data: ChangeContext, evidence: IssueOccurrence) {
  if (selected.status !== 'SUCCESS' || selected.version !== evidence.release) return;
  const first = Number(BigInt(evidence.firstNs) / 1_000_000n);
  if (first < selected.time || first > data.end) return;
  if (first >= data.start) return evidence.windowFirstNs ? undefined : first;
  // For an older first occurrence, a reused SHA alone cannot identify the deployment.
  if (first > selected.time && selected.previous && stillDeployed(rows, selected, data, evidence)) return first;
}

function stillDeployed(rows: Release[], selected: Release, data: ChangeContext, evidence: IssueOccurrence) {
  if (!evidence.windowFirstNs || !selected.event || !matchesOccurrence(selected.event, evidence)) return false;
  const time = Number(BigInt(evidence.windowFirstNs) / 1_000_000n);
  return time >= data.start && time <= data.end && selectRelease(rows, time)?.key === selected.key;
}

function issueRepository(data: ChangeContext, rows: Release[], evidence: IssueOccurrence) {
  const code = observedCode(data, rows, evidence.release);
  if (!code?.repositoryUrl || code.commitSha !== evidence.revision) return;
  const runtime = data.versions.find(item => item.version === evidence.release);
  if (runtime?.revisions.some(item => item.commitSha === evidence.revision && item.signals.includes('logs')))
    return code.repositoryUrl;
}

export function compareReleases(
  data: ChangeContext,
  rows: Release[],
  selected: Release | undefined,
  settings: DeliverySettings | undefined,
  expand?: () => void
) {
  function revisionFor(version: string) {
    const code = observedCode(data, rows, version);
    if (!code?.commitSha) return;
    const { commit, repository } = deliveryLinks(code, settings);
    if (repository && commit) return { repository, commit, sha: code.commitSha };
  }
  function diff(from: string, to: string) {
    if (revisionFor(from) && revisionFor(to)) return versionDiff(rows, settings, from, to, data.versions);
  }
  const baselineVersion = data.truncated ? undefined : priorVersion(rows, selected);
  const sourceFor: IssueSourceResolver = evidence => {
    if (!selected) return;
    const first = occurrenceTime(selected, rows, data, evidence);
    if (first === undefined) return;
    const repository = issueRepository(data, rows, evidence);
    if (!repository) return;
    if (first < data.start) {
      // An immutable line is safe here. The baseline must be read separately before comparing releases.
      const links = sourceLinks(evidence, repository, settings);
      return links && { ...links, beforeWindow: { expand } };
    }
    const attribution = confirmedLine(evidence, rows, selected, first);
    const links = sourceLinks(evidence, repository, settings, attribution);
    // The last edit can predate both releases. Compare the deployed trees, never the line owner.
    if (!links?.line || !baselineVersion || (evidence.comparison && !attribution)) return links;
    const href = diff(baselineVersion, evidence.release);
    return href ? { ...links, comparison: { baseline: baselineVersion, href } } : links;
  };
  return { revisionFor, diff, sourceFor, baselineVersion };
}

export function selectionMessage(rows: Release[], anchor?: number) {
  if (!rows.length) return 'noDeployments';
  if (rows.some(row => row.status === 'SUCCESS' && (anchor === undefined || row.time <= anchor)))
    return 'chooseRelease';
  return anchor === undefined ? 'noSuccess' : 'noPrior';
}

export function windowFailure(findings: ServiceInsight[], selected: Release | undefined) {
  const failed = findings.filter(
    row =>
      row.dimension === 'service.version' &&
      row.kind === 'ERROR_RATE' &&
      row.value !== selected?.version &&
      row.cohort.errors / row.cohort.requests > row.comparison.errors / row.comparison.requests
  );
  return failed.sort((a, b) => b.cohort.errors - a.cohort.errors)[0];
}

export function releaseForFailure(rows: Release[], failure: ServiceInsight, anchor: number) {
  const candidates = rows.filter(
    row => row.status === 'SUCCESS' && row.version === failure.value && row.time <= failure.seenAt
  );
  const release = candidates[0];
  if (release && release.time <= anchor && release.time !== candidates[1]?.time) return release;
}

export function versionFindings(findings: ServiceInsight[], selected: Release | undefined) {
  if (!selected?.version || selected.status !== 'SUCCESS') return [];
  const matches = findings.filter(
    row => row.dimension === 'service.version' && row.value === selected.version && row.seenAt >= selected.time
  );
  return matches.sort((a, b) => Number(b.kind === 'ERROR_RATE') - Number(a.kind === 'ERROR_RATE'));
}
