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

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { evidence, expect, test } from './browser';
import { scratch } from './program';
import { environment, requireSandbox } from './sandbox';
import { type Session } from './wizard';

type ProcessInfo = { java: number; go: number; ppid: number; hashes: string[]; listeners: string[]; stopped?: boolean };

export function privateLogs() {
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8').split('\n');
  if (!mounts.some(m => m.split(' ')[4] === '/var/log')) throw new Error('Requires a private /var/log bind mount');
  const root = statSync(realpathSync(environment('LOG_ROOT')));
  const bound = statSync('/var/log');
  if (root.dev !== bound.dev || root.ino !== bound.ino) throw new Error('Unapproved log mount');
  return '/var/log';
}

export function python<T>(helper: 'managed' | 'sender' | 'workload' | 'sdk', request: object) {
  requireSandbox();
  const allowed = [
    'PATH',
    'HOME',
    'LANG',
    'TZ',
    'PYTHONPATH',
    'GOROOT',
    'GOTOOLCHAIN',
    'HB_RELEASE_DISPOSABLE',
    'HB_RELEASE_ARCH',
    'HB_RELEASE_MANAGER_PORT',
    'HB_RELEASE_HTTP_PORT',
    'HB_RELEASE_AGENT_PATH',
    'HB_RELEASE_SCRATCH',
    'HB_RELEASE_CLIENTS',
    'HB_RELEASE_LOG_ROOT',
    'HB_RELEASE_RUNTIME',
    'HB_RELEASE_COLLECTOR'
  ];
  const env = Object.fromEntries(allowed.map(name => [name, process.env[name]]));
  const r = spawnSync(process.env.HB_RELEASE_PYTHON ?? 'python3', ['-B', '../e2e/release/' + helper + '.py'], {
    encoding: 'utf8',
    input: JSON.stringify(request),
    timeout: 140_000,
    env
  });
  if (r.status !== 0) {
    const lines = Array.from((r.stderr ?? '').matchAll(/\.py", line (\d+)/g), m => m[1]).join(',');
    throw new Error(helper + ' failed, source lines ' + lines);
  }
  return JSON.parse(r.stdout) as T;
}

export function edge(s: Session) {
  const dir = scratch(s.tag);
  let previous: ProcessInfo | undefined;
  let seq = 0;
  const bad = s.blocks.configure_environment.includes('127.0.0.1:19599/');
  const invoke = (action: 'start' | 'stop' | 'recover') =>
    test.step('Packaged collector ' + action, () => {
      const data = python<ProcessInfo>('managed', {
        tag: s.tag,
        action,
        blocks: s.blocks,
        recipe: s.recipe,
        token: s.token,
        bad
      });
      evidence(s.tag + '-process-' + ++seq, data);
      if (action === 'stop') {
        expect(data.stopped).toBe(true);
        return;
      }
      expect(data.go).toBeGreaterThan(1);
      expect(data.java).toBe(data.ppid);
      expect(data.hashes).toHaveLength(4);
      expect(new Set(data.hashes).size).toBe(1);
      expect(data.listeners).toEqual(expect.arrayContaining(['127.0.0.1:4317', '127.0.0.1:4318']));
      if (previous) {
        expect(data.go).not.toBe(previous.go);
        expect(data.java === previous.java).toBe(action === 'recover');
      }
      previous = data;
    });
  const runtimeLog = join(dir, 'edge/logs/otel-runtime.log');
  function failure(pattern: RegExp) {
    const log = existsSync(runtimeLog) ? readFileSync(runtimeLog, 'utf8') : '';
    expect(log.includes(s.token)).toBe(false);
    return pattern.test(log);
  }
  return { dir, start: () => invoke('start'), stop: () => invoke('stop'), recover: () => invoke('recover'), failure };
}
