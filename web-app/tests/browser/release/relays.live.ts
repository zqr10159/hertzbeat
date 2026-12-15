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

import { cpSync, appendFileSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { evidence, expect, test } from './browser';
import { binary, execute, launch, scratch, write } from './program';
import { prove, query, read } from './readback';
import { observe, startCheck, withGuide, type Session } from './wizard';

type Relay = 'fluent_bit' | 'fluentd' | 'syslog' | 'logstash';

async function relay(s: Session, dir: string, id: Relay) {
  const name = id === 'logstash' ? 'otel-logstash.yaml' : 'otel-logs.yaml';
  expect(s.blocks.start_collector).toBe('otelcol-contrib --config ' + name);
  expect(s.blocks.configure_environment === 'HERTZBEAT_TOKEN=' + s.token).toBe(true);
  expect(s.blocks.configure_source.includes(s.token)).toBe(false);
  expect(s.blocks.configure_source).toContain(s.selection.grpcOnly ? 'otlp_grpc/hertzbeat' : 'otlp_http/hertzbeat');
  write(dir, name, s.blocks.configure_source);
  const exe = binary('CONTRIB');
  const version = execute(dir, exe, ['--version']);
  expect(version).toContain('0.167.0');
  const child = launch(dir, exe, ['--config', name], { HERTZBEAT_TOKEN: s.token });
  try {
    await child.ready(/begin running and processing data|Everything is ready/);
    child.identity('contrib', s.tag, s.token, true);
    return child;
  } catch (error) {
    await child.stop();
    throw error;
  }
}

async function idle(s: Session) {
  const first = await startCheck(s);
  const waiting = await observe(s, [], first.detectedAt + 1000);
  await read(s, s.tag + '-idle', waiting, { signal: 'logs' }, true);
}

async function receipt(s: Session, marker: string, suffix: string, exclude?: string) {
  const d = await observe(s, ['logs']);
  const sample = { signal: 'logs' as const, marker, exclude };
  await prove(s, d, [sample], suffix);
  return d;
}

async function forward(s: Session, dir: string, id: 'fluent_bit' | 'fluentd') {
  const bit = id === 'fluent_bit';
  const bin = binary(id.toUpperCase());
  const config = bit ? 'fluent-bit.yaml' : 'fluentd.conf';
  const log = join(dir, 'hertzbeat-sample.log');
  const cursor = join(dir, bit ? 'fluent-bit-offset.db' : 'fluentd.pos');
  const version = execute(dir, bin, ['--version']);
  expect(version).toContain(bit ? '5.2.2' : '1.19.4');
  expect(s.blocks.start_sender).toBe((bit ? 'fluent-bit' : 'fluentd') + ' -c ' + config);
  expect(s.blocks.configure_sender.includes(s.token)).toBe(false);
  write(dir, config, s.blocks.configure_sender);
  write(dir, 'hertzbeat-sample.log', '');
  const first = s.tag + '-initial',
    second = s.tag + '-offline';
  const start = () => launch(dir, bin, ['-c', config]);
  let child = start();
  try {
    await test.step('Wait for the real tail cursor and verify idle reception', async () => {
      await expect
        .poll(() => {
          try {
            return statSync(cursor).isFile();
          } catch {
            return false;
          }
        })
        .toBe(true);
      child.identity('sender', s.tag, s.token);
      await idle(s);
    });
    appendFileSync(log, first + '\n');
    const d = await receipt(s, first, 'initial');
    await test.step('Stop and resume from a persistent position', async () => {
      await child.stop();
      expect(statSync(cursor).size).toBeGreaterThan(0);
      await startCheck(s);
      appendFileSync(log, second + '\n');
      child = start();
      await expect.poll(() => child.live()).toBe(true);
    });
    await receipt(s, second, 'resumed', first);
    const { rows } = await query(s.service, { start: d.context.startedAt, end: Date.now() }, { signal: 'logs' });
    expect(rows.map(r => r.body).sort()).toEqual([first, second].sort());
    evidence(s.tag + '-cursor', { version, bytes: statSync(cursor).size, rows });
  } finally {
    await child.stop();
  }
}

async function logstash(s: Session, dir: string) {
  expect(s.blocks.start_logstash).toBe('bin/logstash -f logstash.conf');
  const home = join(dir, 'logstash');
  const src = join(binary('LOGSTASH'), '../..');
  cpSync(src, home, {
    recursive: true,
    verbatimSymlinks: true,
    filter: path => !['data', 'logs', 'logstash.conf'].some(name => path === join(src, name))
  });
  write(home, 'logstash.conf', s.blocks.configure_logstash);
  const bin = join(home, 'bin/logstash');
  const child = launch(home, bin, ['-f', 'logstash.conf'], {
    LS_JAVA_OPTS: '-Xms320m -Xmx640m -XX:ActiveProcessorCount=2'
  });
  try {
    await child.ready(/Pipelines running/, 75_000);
    expect(child.identity('jvm', s.tag, s.token)).toBe('java');
    expect(child.has(/9\.6\.0/)).toBe(true);
    expect(readFileSync(join(bin, '../../Gemfile.lock'), 'utf8')).toContain('logstash-output-tcp (7.0.1)');
    await idle(s);
    child.child.stdin.write(s.tag + '-jvm\n');
    await receipt(s, s.tag + '-jvm', 'jvm');
    expect(child.live()).toBe(true);
  } finally {
    await child.stop(true);
  }
}

async function syslog(s: Session, dir: string) {
  const args = ['--tcp', '--server', '127.0.0.1', '--port', '15514', '--rfc5424', '--tag', 'hertzbeat'];
  expect(s.blocks.send_syslog).toBe('logger ' + args.join(' '));
  expect(execute(dir, 'logger', ['--version'])).toContain('2.39.3');
  await idle(s);
  const marker = s.tag + '-rfc5424';
  execute(dir, 'logger', args, {}, marker + '\n');
  await receipt(s, marker, 'syslog');
}

for (const protocol of ['http', 'grpc'])
  for (const id of ['syslog', 'fluent_bit', 'fluentd', 'logstash'] as const) {
    test(
      'external logs • ' + id + ' through local Contrib over ' + protocol,
      { tag: `@${id}-${protocol}` },
      async ({ page, tag }) => {
        test.setTimeout(210_000);
        await withGuide(page, tag, { id, supported: ['logs'], grpcOnly: protocol === 'grpc' }, async s => {
          const dir = scratch(tag);
          const collector = await test.step('Run the unmodified Contrib receiver and exporter', () =>
            relay(s, dir, id));
          try {
            await test.step('Send a marked record from ' + id, async () => {
              if (id === 'syslog') await syslog(s, dir);
              else if (id === 'logstash') await logstash(s, dir);
              else await forward(s, dir, id);
              expect(collector.live()).toBe(true);
            });
          } finally {
            await collector.stop();
          }
        });
      }
    );
  }
