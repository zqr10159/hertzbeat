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
import { appendFileSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { evidence, expect, test, origin } from './browser';
import { binary, execute, launch, scratch, write } from './program';
import { send } from './otlp';
import { prove, query, read } from './readback';
import { localPort } from './sandbox';
import { observe, sha256, signals, startCheck, withGuide, type Session } from './wizard';

for (const wire of ['http', 'grpc'] as const) {
  test(
    'external Collector • merge one copied exporter into every pipeline over ' + wire,
    { tag: `@contrib-${wire}` },
    async ({ page, tag }) => {
      await withGuide(
        page,
        tag,
        { id: 'opentelemetry_collector', supported: signals, grpcOnly: wire === 'grpc' },
        async s => {
          const dir = scratch(tag);
          const exporter = 'otlp_' + wire + '/hertzbeat';
          const server = wire === 'http' ? origin() + '/api/otlp' : '127.0.0.1:' + localPort('GRPC');
          const config =
            'receivers:\n  otlp:\n    protocols:\n      http:\n        endpoint: 127.0.0.1:4318\n      grpc:\n        endpoint: 127.0.0.1:4317\n' +
            s.blocks.configure_exporter +
            '\nservice:\n  pipelines:\n' +
            signals
              .map(signal => '    ' + signal + ':\n      receivers: [otlp]\n      exporters: [' + exporter + ']\n')
              .join('');
          const bin = binary('CONTRIB');
          await test.step('Keep the real exporter and token reference intact', () => {
            expect(s.blocks.configure_environment === 'HERTZBEAT_TOKEN=' + s.token).toBe(true);
            expect(s.blocks.configure_exporter).toContain('  ' + exporter + ':\n    endpoint: ' + server + '\n');
            expect(config.includes(s.token)).toBe(false);
            expect(execute(dir, bin, ['--version'])).toContain('0.167.0');
            write(dir, 'collector.yaml', config);
          });
          const child = launch(dir, bin, ['--config', 'collector.yaml'], { HERTZBEAT_TOKEN: s.token });
          try {
            await test.step('Send marked OTLP through the external process and prove its identity', async () => {
              await child.ready(/Everything is ready|begin running and processing data/);
              child.identity('contrib', tag, s.token, true);
              await startCheck(s);
              const batch = send(s, wire, wire);
              await prove(s, await observe(s, signals), batch.samples);
              expect(child.live()).toBe(true);
            });
          } finally {
            await child.stop();
          }
        }
      );
    }
  );
}

// Run only the reviewed installer. Its sole network input is the release archive, fetched
// and verified in the dependency step before entering the loopback-only namespace.
function installVector(s: Session, dir: string) {
  const hash = '608693a8282198e7949cda0b3ac4ed0a81442dfc38e0271e71f384f10351d2e2';
  const archive = binary('VECTOR_ARCHIVE');
  const script = s.blocks.install_vector;
  expect(sha256(script)).toBe('f27f7b43bb74159eb9510493a3297e678f9f7d856c7d95cfac6770af713b698a');
  expect(sha256(readFileSync(archive))).toBe(hash);
  const url =
    'https://github.com/vectordotdev/vector/releases/download/v0.64.0/vector-0.64.0-aarch64-unknown-linux-gnu.tar.gz';
  const cached = `curl() {
    test "$#" = 6 && test "$1 $2 $3 $4" = "-fLsS --retry 3 -o" && test "$6" = "$ARCHIVE_URL" || return 1
    cp -- "$ARCHIVE" "$5"
 }
`;
  const output = execute(
    dir,
    'bash',
    ['-euo', 'pipefail', '-s'],
    { ARCHIVE: archive, ARCHIVE_URL: url },
    cached + script
  );
  expect(output).toContain('vector.tar.gz: OK');
  expect(output).toContain('vector 0.64.0');
  const bin = join(dir, '.hertzbeat-vector/vector');
  expect(statSync(bin).mode & 0o777).toBe(0o700);
  expect(s.blocks.start_vector).toBe('./.hertzbeat-vector/vector --config vector.yaml');
  expect(s.blocks.configure_environment === 'HERTZBEAT_TOKEN=' + s.token).toBe(true);
  expect(s.blocks.configure_source.includes(s.token)).toBe(false);
  write(dir, 'vector.yaml', s.blocks.configure_source);
  write(dir, 'hertzbeat-sample.log', '');
  evidence(s.tag + '-installation', { url, hash, sha256: sha256(readFileSync(bin)), output });
  return bin;
}

test(
  'Vector • pinned glibc installation and offline log delivery after restart',
  { tag: '@vector' },
  async ({ page, tag }) => {
    test.setTimeout(215_000);
    await withGuide(page, tag, { id: 'vector', supported: ['logs'] }, async s => {
      const dir = scratch(tag);
      const bin = await test.step('Install the pinned archive using the copied installer', () => installVector(s, dir));
      const log = join(dir, 'hertzbeat-sample.log');
      const file = join(dir, '.hertzbeat-vector/state/sample_file/checkpoints.json');
      const run = () => launch(dir, bin, ['--config', 'vector.yaml'], { HERTZBEAT_TOKEN: s.token });
      const first = tag + '-start',
        second = tag + '-offline',
        third = tag + '-resumed';
      const append = (marker: string) => appendFileSync(log, marker + '\n');
      const start = (await startCheck(s)).context.startedAt;
      let child = run();
      try {
        await test.step('Check idle state before appending the first record', async () => {
          await child.ready(/Vector has started|Starting file server/);
          child.identity('vector1', tag, s.token, true);
          const d = await observe(s, [], Date.now() + 1500);
          await read(s, tag + '-idle', d, { signal: 'logs' }, true);
          append(first);
        });
        await prove(s, await observe(s, ['logs']), [{ signal: 'logs', marker: first }]);
        await test.step('Verify the persisted byte offset, append while down and restart', async () => {
          await child.stop();
          const checkpoint = JSON.parse(readFileSync(file, 'utf8')) as { checkpoints: { position: number }[] };
          const bytes = statSync(log).size;
          expect(checkpoint.checkpoints.map(c => c.position)).toEqual([bytes]);
          evidence(tag + '-offset', { bytes, checkpoint });
          await startCheck(s);
          append(second);
          child = run();
          await child.ready(/Vector has started|Starting file server/);
          child.identity('vector2', tag, s.token, true);
        });
        await prove(s, await observe(s, ['logs']), [{ signal: 'logs', marker: second, exclude: first }], 'resume');
        await test.step('Check exactly one copy of each record across both processes', async () => {
          append(third);
          const results = () => query(s.service, { start, end: Date.now() }, { signal: 'logs' });
          await expect.poll(async () => (await results()).rows.length).toBe(3);
          await child.stop();
          const data = await results();
          expect(data.rows.map(row => (JSON.parse(row.body as string) as { message: string }).message).sort()).toEqual(
            [first, second, third].sort()
          );
          evidence(tag + '-offset-final', data);
        });
      } finally {
        await child.stop();
      }
    });
  }
);

test('PowerShell • measure the native Linux process twice', { tag: '@powershell' }, async ({ page, tag }) => {
  await withGuide(page, tag, { id: 'powershell', supported: ['metrics'] }, async s => {
    const dir = scratch(tag);
    const bin = binary('PWSH');
    const env = { POWERSHELL_TELEMETRY_OPTOUT: '1', POWERSHELL_UPDATECHECK: 'Off' };
    const run = (script: string) =>
      execute(
        dir,
        bin,
        [
          '-NoLogo',
          '-NonInteractive',
          '-NoProfile',
          '-Command',
          '& ([scriptblock]::Create([Console]::In.ReadToEnd())) | ConvertTo-Json -Compress'
        ],
        env,
        script
      );
    const script = s.blocks.send_metrics;
    const config = JSON.stringify({
      uri: origin() + '/api/otlp/v1/metrics',
      resource: {
        'service.name': s.service.name,
        'service.namespace': s.service.namespace,
        'deployment.environment.name': s.service.environment,
        'service.instance.id': s.service.serviceInstanceId
      },
      route: null
    });
    await test.step('Verify the copied script against the approved source and native interpreter', () => {
      expect(sha256(script.replace(config, '@config@').replace(s.token, '@token@'))).toBe(
        '95a2fcf3b1de6b7931ae54d5ae1b2347379584780cf0b9455f6a1696d0e6c1af'
      );
      const version: unknown = JSON.parse(
        run(
          '[pscustomobject]@{version=$PSVersionTable.PSVersion.ToString();linux=$IsLinux;arch=[Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture.ToString()}'
        )
      );
      expect(version).toEqual({ version: '7.7.1', linux: true, arch: 'Arm64' });
      evidence(tag + '-native', { version, sha256: sha256(readFileSync(bin)) });
    });
    for (const phase of ['first', 'second']) {
      await test.step('Check the exact WorkingSet64 and time of process ' + phase, async () => {
        await startCheck(s);
        const point = JSON.parse(run(script)) as { bytes: number; timeUnixNano: string; metric: string };
        expect(point.bytes).toBeGreaterThan(0);
        expect(point.metric).toBe('powershell.process.working_set');
        const d = await observe(s, ['metrics']);
        expect(d.signals.metrics.lastReceivedAt).toBe(Number(BigInt(point.timeUnixNano) / 1_000_000n));
        evidence(tag + '-' + phase + '-point', point);
        await prove(
          s,
          d,
          [{ signal: 'metrics', metric: 'powershell_process_working_set_bytes', value: point.bytes }],
          phase
        );
      });
    }
  });
});
