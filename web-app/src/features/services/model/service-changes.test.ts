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

import { describe, expect, it } from 'vitest';
import { releases, selectRelease, versionEvidence, type ChangeContext, type DeploymentEvent } from './service-changes';
import { deliveryLinks, sourceLinks, versionDiff } from './delivery-links';
import { compareReleases, releaseSource, versionFindings } from './release-investigation';
import type { DeliverySettings } from './delivery-settings';

const identity = { serviceName: 'checkout', environment: 'prod' };
const repo = 'https://git.example.com/shop/checkout';
const pipeline = 'https://build.example.com/job/checkout';
const settings: DeliverySettings = {
  locations: [{ id: '1', provider: 'gitlab', repositoryUrl: repo, paths: ['app'] }],
  pipelines: [{ id: 'build', url: pipeline }],
  suggestions: [],
  fingerprints: []
};
const deployed: DeploymentEvent = {
  ...identity,
  source: 'ci',
  eventId: '22',
  time: 250,
  version: '2.0',
  status: 'SUCCESS',
  rollback: false,
  commitSha: 'a'.repeat(40),
  repositoryUrl: repo,
  pullRequest: '25',
  pipelineId: 'build',
  runUrl: pipeline + '/44'
};
const previous = { ...deployed, eventId: '21', time: 180, version: '1.0', commitSha: 'b'.repeat(40) };
const context: ChangeContext = {
  workspaceId: 'abc',
  state: 'ready',
  identity,
  start: 200,
  end: 500,
  telemetry: 'ready',
  entityId: '13',
  candidates: [],
  events: [deployed],
  previous,
  versions: [{ version: '2.0', firstSeen: 260, lastSeen: 400, signals: ['traces'], revisions: [] }],
  requestGroups: [],
  deployments: [],
  trend: [],
  monitors: [],
  truncated: false
};

describe('release investigation', () => {
  it('uses an earlier success at the alert instant and never substitutes a later release or a failed attempt', () => {
    const rows = releases({
      ...context,
      events: [deployed, { ...deployed, eventId: '23', time: 300, status: 'FAILED' }]
    });
    expect(selectRelease(rows, 240)?.event).toEqual(previous);
    expect(selectRelease(rows, 250)?.event).toEqual(deployed);
    expect(selectRelease(rows, 500)?.event).toEqual(deployed);
    expect(selectRelease(rows, 500, rows[0]!.key)?.event?.status).toBe('FAILED');
    expect(selectRelease(rows, 100)).toBeUndefined();
  });
  it('does not silently replace a missing explicit selection or a truncated interval with an older success', () => {
    const rows = releases(context);
    expect(selectRelease(rows, 500, 'missing')).toBeUndefined();
    expect(selectRelease(rows, 240, undefined, true)).toBeUndefined();
    expect(selectRelease(rows, 240, rows[1]!.key, true)?.event).toEqual(previous);
  });
  it('does not choose a winner when two different successful versions have the same timestamp', () => {
    const other: DeploymentEvent = { ...deployed, eventId: 'other', version: '3.0' };
    const rows = releases({ ...context, events: [deployed, other] });
    expect(selectRelease(rows, 500)).toBeUndefined();
    expect(selectRelease(rows, 500, rows[1]!.key)?.event).toEqual(other);
  });
  it('requires an explicit choice for simultaneous releases even if their version tags match', () => {
    const rebuild = { ...deployed, eventId: 'rebuild', commitSha: 'f'.repeat(40), runUrl: pipeline + '/45' };
    for (const events of [
      [deployed, rebuild],
      [rebuild, deployed]
    ]) {
      const rows = releases({ ...context, events });
      expect(selectRelease(rows, deployed.time)).toBeUndefined();
      expect(selectRelease(rows, deployed.time, rows[0]!.key)?.event).toEqual(events[0]);
    }
  });
  it('keeps OTLP events navigable and separate from span observations', () => {
    const rows = releases({
      ...context,
      events: [],
      previous: null,
      deployments: [{ time: 220, version: '1.2', logUid: 'id' }]
    });
    expect(rows).toHaveLength(1);
    expect(selectRelease(rows, 250)?.logUid).toEqual('id');
    expect(versionEvidence(rows[0], rows, context.versions)).toBe('unobserved');
  });
  it('distinguishes observed versions from multiple possible revisions', () => {
    const rows = releases({ ...context, events: [deployed, { ...previous, time: 221, version: '2.0' }] });
    expect(versionEvidence(rows[0], rows, context.versions)).toBe('ambiguous');
    expect(versionEvidence(rows[0], rows.slice(0, 1), context.versions)).toBe('observed');
    expect(versionEvidence(rows[0], rows.slice(0, 1), [])).toBe('unobserved');
  });
  it('requires a single revision across the release and runtime and never turns a signal into a deployment', () => {
    const rows = releases(context);
    const versions: ChangeContext['versions'] = [
      { ...context.versions[0]!, revisions: [{ commitSha: 'f'.repeat(40), repositoryUrl: repo, signals: ['traces'] }] }
    ];
    expect(versionEvidence(rows[0], rows, versions)).toBe('ambiguous');
    expect(versionDiff(rows, settings, '1.0', '2.0', versions)).toBeUndefined();
    expect(releases({ ...context, events: [], previous: null, versions })).toHaveLength(0);
    const matching = { commitSha: deployed.commitSha!, repositoryUrl: repo };
    versions[0]!.revisions = [{ ...matching, signals: ['traces'] }];
    expect(versionEvidence(rows[0], rows, versions)).toBe('observed');
    expect(versionDiff(rows, settings, '1.0', '2.0', versions)).toContain('/-/compare/');
  });
  it('never converts an unconfirmed origin into an external link', () => {
    expect(deliveryLinks(deployed, undefined)).toEqual({});
    expect(
      deliveryLinks({ ...deployed, repositoryUrl: repo + '-evil', runUrl: pipeline + '-evil/42' }, settings).commit
    ).toBeUndefined();
    for (const runUrl of [
      pipeline + '-evil/42',
      pipeline + '/../other',
      pipeline + '/%2e%2e/other',
      pipeline + '/42?token=secret',
      pipeline + '/42%23secret',
      pipeline + '/42%3Ftoken',
      pipeline + '/build//other',
      pipeline + '/build;redirect=other',
      'javascript:alert(1)'
    ]) {
      expect(deliveryLinks({ ...deployed, runUrl }, settings).run).toBeUndefined();
    }
    expect(deliveryLinks({ ...deployed, commitSha: 'abc1234' }, settings).commit).toBeUndefined();
  });
  it('allows repository-only navigation without guessing a provider or borrowing a CI address', () => {
    const other: DeliverySettings = { ...settings, locations: [{ ...settings.locations[0]!, provider: 'git' }] };
    const links = deliveryLinks(deployed, other);
    expect(links.repository).toBe(repo);
    expect(links.commit).toBeUndefined();
    expect(links.request).toBeUndefined();
    expect(links.run).toBe(deployed.runUrl);
    expect(versionDiff(releases(context), other, '1.0', '2.0', context.versions)).toBeUndefined();
  });

  it('adapts source paths independently of the CI host and anchors a Gitea line to the deployed revision', () => {
    const tea: DeliverySettings = {
      ...settings,
      locations: [{ ...settings.locations[0]!, provider: 'gitea', paths: ['lib'] }]
    };
    expect(deliveryLinks(deployed, tea)).toMatchObject({
      commit: repo + '/commit/' + deployed.commitSha,
      request: repo + '/pulls/25',
      run: deployed.runUrl
    });
    const location = {
      release: '2.0',
      revision: deployed.commitSha!,
      commit: previous.commitSha,
      path: 'lib/A B.java',
      line: 10
    };
    expect(sourceLinks(location, repo, tea)?.line).toBe(
      repo + '/src/commit/' + deployed.commitSha + '/lib/A%20B.java#L10'
    );
    // A host that compares only incoming commits reports no differences in the rollback direction.
    expect(versionDiff(releases(context), tea, '2.0', '1.0', context.versions)).toBeUndefined();
  });

  it('builds provider-specific Git links and compares only unambiguous deploys of the same repository', () => {
    const rows = releases(context);
    expect(deliveryLinks(deployed, settings)).toMatchObject({
      commit: repo + '/-/commit/' + deployed.commitSha,
      request: repo + '/-/merge_requests/25',
      run: deployed.runUrl
    });
    expect(versionDiff(rows, settings, '1.0', '2.0', context.versions)).toBe(
      repo + '/-/compare/' + previous.commitSha + '..' + deployed.commitSha
    );
    expect(
      versionDiff(
        [...rows, { ...rows[0]!, event: { ...deployed, commitSha: 'c'.repeat(40) } }],
        settings,
        '1.0',
        '2.0',
        context.versions
      )
    ).toBeUndefined();
    expect(versionDiff(rows, undefined, '1.0', '2.0', context.versions)).toBeUndefined();
    expect(versionDiff(rows, settings, '2.0', '1.0', context.versions)).toBe(
      repo + '/-/compare/' + deployed.commitSha + '..' + previous.commitSha
    );
  });
});

describe('code evidence for incident response', () => {
  const revision = {
    repositoryUrl: repo,
    commitSha: deployed.commitSha!,
    signals: ['traces', 'logs'] as ('traces' | 'logs')[]
  };
  const observed = { ...context.versions[0]!, signals: ['traces', 'logs', 'metrics'] as const, revisions: [revision] };
  const live: ChangeContext = {
    ...context,
    versions: [
      { ...observed, signals: [...observed.signals] },
      { ...context.versions[0]!, version: '1.0' }
    ]
  };
  const selected = releases(live)[0]!;
  const source = (data: ChangeContext, row = selected) => releaseSource(data, releases(data), row);
  it('names only signals that supplied a paired repository and revision', () => {
    expect(source(live)).toMatchObject({
      kind: 'matched',
      signals: ['traces', 'logs'],
      code: { commitSha: deployed.commitSha }
    });
    expect(source(context).kind).toBe('deployment');
    const withoutCode = {
      ...selected,
      event: { ...deployed, repositoryUrl: null, commitSha: null, pullRequest: null }
    };
    expect(source({ ...live, events: [withoutCode.event] }, withoutCode)).toMatchObject({
      kind: 'runtime',
      code: revision
    });
    expect(source(live, { ...selected, status: 'FAILED' }).kind).toBe('attempt');
  });
  it('does not imply that a row explains errors when the runtime predates it, is incomplete or disagrees', () => {
    expect(source({ ...live, telemetry: 'unavailable' }).kind).toBe('partial');
    expect(source({ ...live, truncated: true }).kind).toBe('partial');
    expect(source(live, { ...selected, time: 450 }).kind).toBe('deployment');
    const other = { ...live.versions[0]!, revisions: [{ ...revision, commitSha: 'f'.repeat(40) }] };
    expect(source({ ...live, versions: [other] }).kind).toBe('ambiguous');
    const wrongRepo = { ...selected, event: { ...deployed, repositoryUrl: repo + '-other', commitSha: null } };
    expect(source({ ...live, events: [wrongRepo.event] }, wrongRepo).kind).toBe('ambiguous');
  });
  it('compares the prior distinct successful version and only exposes uniquely confirmed full commits', () => {
    const intervening = { ...previous, eventId: 'miss', time: 235, status: 'FAILED' as const, version: 'no' };
    const later = { ...previous, eventId: 'next', time: 350, version: '3' };
    const data = { ...live, events: [later, intervening, deployed] };
    const comparison = compareReleases(data, releases(data), selected, settings);
    expect(comparison.baselineVersion).toBe('1.0');
    expect(comparison.revisionFor('2.0')).toEqual({
      repository: repo,
      commit: repo + '/-/commit/' + deployed.commitSha,
      sha: deployed.commitSha
    });
    expect(comparison.diff('1.0', '2.0')).toContain('/-/compare/');
    for (const partial of [
      { ...data, truncated: true },
      { ...data, telemetry: 'unavailable' as const }
    ]) {
      const result = compareReleases(partial, releases(partial), selected, settings);
      expect(result.revisionFor('2.0')).toBeUndefined();
      expect(result.diff('1.0', '2.0')).toBeUndefined();
    }
    const conflict = {
      ...data,
      events: [...data.events, { ...deployed, time: 220, eventId: 'conflict', commitSha: 'd'.repeat(40) }]
    };
    expect(compareReleases(conflict, releases(conflict), selected, settings).revisionFor('2.0')).toBeUndefined();
    const tied = { ...live, events: [deployed, { ...previous, eventId: 'one', time: 230 }, { ...later, time: 230 }] };
    expect(compareReleases(tied, releases(tied), selected, settings).baselineVersion).toBeUndefined();
  });
  it('requires the exact pair of deployments for line-level evidence, including repeat deployments', () => {
    const comparison = {
      state: 'changed' as const,
      source: deployed.source,
      eventId: deployed.eventId,
      repositoryUrl: repo,
      baselineVersion: previous.version,
      baselineRevision: previous.commitSha,
      baselineSource: previous.source,
      baselineEventId: previous.eventId
    };
    const row = {
      release: '2.0',
      revision: revision.commitSha,
      commit: 'c'.repeat(40),
      path: 'quote.java',
      line: 10,
      firstNs: '260000000',
      comparison
    };
    const resolve = (data = live) => compareReleases(data, releases(data), selected, settings).sourceFor;
    expect(resolve()(row)?.attribution).toEqual({
      state: 'changed',
      baselineVersion: '1.0',
      baselineRevision: previous.commitSha
    });
    expect(compareReleases(live, releases(live), selected, undefined).sourceFor(row)?.attribution?.state).toBe(
      'changed'
    );
    expect(resolve()({ ...row, firstNs: '249999999' })).toBeUndefined();
    for (const mismatch of [
      { eventId: 'other' },
      { source: 'other' },
      { repositoryUrl: repo + '-fork' },
      { baselineRevision: 'd'.repeat(40) },
      { baselineSource: 'other' },
      { baselineEventId: 'retry' },
      { baselineVersion: 'unrelated' }
    ]) {
      expect(resolve()({ ...row, comparison: { ...comparison, ...mismatch } })?.attribution).toBeUndefined();
    }
    for (const extra of [
      { ...previous, time: 235, eventId: 'repeated' },
      { ...previous, eventId: 'tied' },
      { ...deployed, time: 255, eventId: 'later' }
    ]) {
      expect(resolve({ ...live, events: [deployed, extra] })(row)?.attribution).toBeUndefined();
    }
    const basic: DeliverySettings = { ...settings, locations: [{ ...settings.locations[0]!, provider: 'git' }] };
    const local = compareReleases(live, releases(live), selected, basic).sourceFor(row);
    expect(local?.repository).toBe(repo);
    expect(local?.candidate).toBeUndefined();
    expect(local?.attribution?.state).toBe('changed');
  });

  it('keeps source links for a first occurrence before the window only on the exact prior deployment', () => {
    const window = { ...live, start: 310, events: [], previous: deployed };
    const comparison = {
      state: 'changed' as const,
      source: deployed.source,
      eventId: deployed.eventId,
      repositoryUrl: repo,
      baselineSource: previous.source,
      baselineEventId: previous.eventId,
      baselineVersion: previous.version,
      baselineRevision: previous.commitSha
    };
    const issue = {
      firstNs: '260000000',
      windowFirstNs: '315000000',
      release: deployed.version,
      revision: revision.commitSha,
      commit: 'c'.repeat(40),
      path: 'app/quote.java',
      line: 10,
      comparison
    };
    const resolve = (data: ChangeContext = window) => {
      const rows = releases(data);
      return compareReleases(
        data,
        rows,
        rows.find(row => row.previous),
        settings
      ).sourceFor;
    };
    const links = resolve()(issue);
    expect(links?.line).toBe(repo + '/-/blob/' + issue.revision + '/app/quote.java#L10');
    expect(links?.candidate).toBe(repo + '/-/commit/' + issue.commit);
    expect(links?.beforeWindow).toBeDefined();
    expect(links?.attribution).toBeUndefined();
    expect(links?.comparison).toBeUndefined();
    for (const mismatch of [
      { comparison: undefined },
      { comparison: { ...comparison, eventId: 'other-run' } },
      { comparison: { ...comparison, source: 'other-ci' } },
      { comparison: { ...comparison, repositoryUrl: repo + '-fork' } },
      { revision: previous.commitSha },
      { release: previous.version },
      { path: 'other/quote.java' },
      { windowFirstNs: undefined },
      { windowFirstNs: '309999999' },
      { windowFirstNs: '501000000' },
      { firstNs: '314999999' },
      { firstNs: '249999999' },
      { firstNs: '250000000' },
      { firstNs: '501000000' }
    ])
      expect(resolve()({ ...issue, ...mismatch })).toBeUndefined();
    expect(resolve({ ...window, truncated: true })(issue)).toBeUndefined();
    expect(resolve({ ...window, previous: { ...deployed, rollback: true } })(issue)).toBeUndefined();
    expect(resolve({ ...window, previous: { ...deployed, eventId: 'redeployed' } })(issue)).toBeUndefined();
    const retry = { ...deployed, time: 312, eventId: 'retry' };
    expect(resolve({ ...window, events: [retry] })(issue)).toBeUndefined();
    expect(resolve({ ...window, events: [{ ...retry, status: 'FAILED' }] })(issue)?.line).toEqual(links?.line);
    expect(resolve({ ...window, deployments: [{ version: deployed.version, time: 315 }] })(issue)).toBeUndefined();
  });

  describe('non-merge range for a verified line comparison', () => {
    const commit = 'c'.repeat(40);
    const commits = [revision.commitSha, 'e'.repeat(40), commit];
    const comparison = {
      state: 'changed' as const,
      source: deployed.source,
      eventId: deployed.eventId,
      repositoryUrl: repo,
      baselineVersion: previous.version,
      baselineRevision: previous.commitSha,
      baselineSource: previous.source,
      baselineEventId: previous.eventId,
      range: { commits, truncated: false }
    };
    const row = {
      release: deployed.version,
      firstNs: '260000000',
      revision: revision.commitSha,
      path: 'app/quote.java',
      line: 10,
      commit,
      comparison
    };
    const resolve = (data = live, trusted?: DeliverySettings) =>
      compareReleases(data, releases(data), selected, trusted).sourceFor;

    it('builds ordered links with the configured repository provider and preserves the tree diff', () => {
      for (const provider of ['gitlab', 'github', 'gitea', 'git'] as const) {
        const bound = { ...settings, locations: [{ ...settings.locations[0]!, provider, paths: ['app/**'] }] };
        const result = resolve(live, bound)(row);
        const prefix = provider === 'gitlab' ? '/-/commit/' : '/commit/';
        expect(result?.attribution?.range).toEqual({
          truncated: false,
          commits: commits.map(sha => ({ sha, href: provider === 'git' ? undefined : repo + prefix + sha }))
        });
        if (provider === 'gitlab') expect(result?.comparison?.href).toContain(previous.commitSha + '..' + row.revision);
      }
    });

    it('keeps verified SHAs unlinked without a trusted repository binding', () => {
      for (const trusted of [
        undefined,
        { ...settings, locations: [], suggestions: [{ repositoryUrl: repo, paths: [] }] },
        { ...settings, locations: [{ ...settings.locations[0]!, repositoryUrl: repo + '-fork' }] }
      ]) {
        expect(resolve(live, trusted)(row)?.attribution?.range?.commits).toEqual(commits.map(sha => ({ sha })));
      }
    });

    it('rejects mismatched events, superseded deployments and rollbacks on either side', () => {
      for (const mismatch of [
        { source: 'other' },
        { eventId: 'other' },
        { baselineSource: 'other' },
        { baselineEventId: 'other' },
        { repositoryUrl: repo + '-fork' }
      ]) {
        const bad = { ...row, comparison: { ...comparison, ...mismatch } };
        expect(resolve(live, settings)(bad)?.attribution).toBeUndefined();
      }
      for (const data of [
        { ...live, previous: { ...previous, rollback: true } },
        { ...live, events: [{ ...deployed, rollback: true }] },
        { ...live, events: [deployed, { ...deployed, eventId: 'retry', time: 255 }] },
        { ...live, truncated: true }
      ]) {
        expect(resolve(data, settings)(row)?.attribution).toBeUndefined();
      }
    });

    it('limits native line, candidate and release range links to safe lines in the bound source paths', () => {
      const sibling = resolve(live, settings)({ ...row, path: 'another-service/quote.java' });
      expect(sibling?.line).toBeUndefined();
      expect(sibling?.candidate).toBeUndefined();
      expect(sibling?.comparison).toBeUndefined();
      expect(sibling?.attribution?.range?.commits.every(item => !item.href)).toBe(true);
      const unsafe = resolve(live, settings)({ ...row, path: '../quote.java' });
      expect(unsafe?.attribution?.range?.commits.some(entry => entry.href)).not.toBe(true);
      const scoped = (paths: string[], path: string) => {
        const bound = { ...settings, locations: [{ ...settings.locations[0]!, paths }] };
        return resolve(live, bound)({ ...row, path })?.attribution?.range?.commits[1]?.href;
      };
      for (const paths of [[], ['app'], ['app/**'], ['app/quote.java'], ['src/**', 'app/**/*.java']]) {
        expect(scoped(paths, row.path)).toBe(repo + '/-/commit/' + commits[1]);
      }
      expect(scoped(['app/**'], 'app-other/quote.java')).toBeUndefined();
      expect(scoped(['app/*'], 'app/lib/quote.java')).toBeUndefined();
      expect(scoped(['app/**/quote.????'], 'app/lib/quote.java')).toBe(repo + '/-/commit/' + commits[1]);
      expect(scoped(['app/**/quote.????'], 'app/lib/quote.ts')).toBeUndefined();
    });
  });

  it('links the deployed line and its last edit only for the selected, confirmed log revision', () => {
    const row = {
      firstNs: '260000000',
      release: '2.0',
      revision: revision.commitSha,
      commit: 'c'.repeat(40),
      path: 'app/src/a b.ts',
      line: 31
    };
    const resolve = (data = live) => compareReleases(data, releases(data), selected, settings).sourceFor;
    const source = resolve();
    expect(source(row)).toEqual({
      repository: repo,
      deployment: repo + '/-/commit/' + row.revision,
      candidate: repo + '/-/commit/' + row.commit,
      line: repo + '/-/blob/' + row.revision + '/app/src/a%20b.ts#L31',
      comparison: { baseline: '1.0', href: repo + '/-/compare/' + previous.commitSha + '..' + row.revision }
    });
    for (const data of [
      { ...live, previous: null },
      { ...live, previous: { ...previous, commitSha: row.revision } },
      { ...live, previous: { ...previous, repositoryUrl: repo + '-other' } },
      { ...live, events: [deployed, { ...previous, eventId: 'other', commitSha: row.commit, time: 220 }] }
    ]) {
      const links = resolve(data)(row);
      expect(links?.candidate).toBe(repo + '/-/commit/' + row.commit);
      expect(links?.comparison).toBeUndefined();
    }
    for (const change of [
      { release: 'old' },
      { revision: row.commit },
      { path: '../a.ts' },
      { path: 'a/./file' },
      { path: 'bad\\file' },
      { commit: 'other' },
      { line: 0 }
    ]) {
      expect(source({ ...row, ...change })).toBeUndefined();
    }
    expect(resolve({ ...live, truncated: true })(row)).toBeUndefined();
    expect(
      resolve({ ...live, versions: [{ ...live.versions[0]!, revisions: [{ ...revision, signals: ['traces'] }] }] })(row)
    ).toBeUndefined();
    expect(resolve({ ...live, events: [deployed, { ...deployed, commitSha: row.commit }] })(row)).toBeUndefined();
    expect(compareReleases(live, releases(live), selected, undefined).sourceFor(row)).toBeUndefined();
  });
  it('prioritizes the error sample without mutating evidence and drops samples preceding this rollout', () => {
    const cohort = { requests: 40, errors: 4, meanLatencyMs: 30 };
    const latency = {
      dimension: 'service.version',
      kind: 'LATENCY' as const,
      value: '2.0',
      cohort,
      comparison: { ...cohort, errors: 0 },
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      seenAt: 350
    };
    const error = { ...latency, kind: 'ERROR_RATE' as const };
    const rows = [latency, error, { ...error, seenAt: 240 }, { ...error, value: '1.0' }];
    expect(versionFindings(rows, selected)).toEqual([error, latency]);
    expect(rows[0]).toBe(latency);
    expect(versionFindings(rows, { ...selected, status: 'FAILED' })).toEqual([]);
  });
});
