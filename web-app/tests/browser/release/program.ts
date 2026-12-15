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

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { environment, requireSandbox } from './sandbox';
import { evidence, expect } from './browser';
import { sha256 } from './wizard';

export function scratch(tag: string) {
  const root = environment('SCRATCH');
  if (!isAbsolute(root) || !/^hb-[a-z0-9-]+$/.test(tag)) throw new Error('Invalid test directory');
  const cwd = join(root, tag);
  mkdirSync(cwd, { mode: 0o700 });
  return cwd;
}

export function write(cwd: string, name: string, data: string | Buffer) {
  if (!/^[a-z0-9_.-]+$/i.test(name)) throw new Error('Invalid configuration filename');
  writeFileSync(join(cwd, name), data, { flag: 'wx', mode: 0o600 });
}

const isolated = (cwd: string, extra: NodeJS.ProcessEnv = {}) => ({
  HOME: cwd,
  PATH: '/usr/local/bin:/usr/bin:/bin',
  LANG: 'C.UTF-8',
  TZ: 'UTC',
  NO_PROXY: '*',
  GOMAXPROCS: '2',
  ...extra
});

export function execute(cwd: string, bin: string, args: string[], env: NodeJS.ProcessEnv = {}, input?: string) {
  requireSandbox();
  const r = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    env: isolated(cwd, env),
    timeout: 130_000,
    input,
    maxBuffer: 16 * 1024 * 1024
  });
  if (r.status !== 0) throw new Error('Command failed with status ' + r.status);
  return r.stdout.trim();
}

export function binary(name: string) {
  const value = environment(name);
  if (!isAbsolute(value)) throw new Error('An absolute executable path is required');
  return value;
}

// Capture child output in memory only. No browser or server credentials are inherited.
export function launch(cwd: string, bin: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  requireSandbox();
  const child = spawn(bin, args, { cwd, env: isolated(cwd, env), stdio: 'pipe' });
  let output = '',
    error = false;
  const append = (part: Buffer) => {
    output = (output + part.toString()).slice(-64000);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.on('error', () => {
    error = true;
  });
  child.stdin.on('error', () => {
    error = true;
  });
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
  const live = () => !error && child.exitCode === null && child.signalCode === null && Boolean(child.pid);
  async function ready(matches: RegExp, timeout = 25_000) {
    await expect
      .poll(
        () => {
          if (!live()) throw new Error('Test program exited before readiness');
          return matches.test(output);
        },
        { timeout, intervals: [100, 250, 500] }
      )
      .toBe(true);
  }
  function identity(name: string, tag: string, token: string, upstream = false) {
    expect(live()).toBe(true);
    const root = '/proc/' + child.pid;
    const exe = readlinkSync(root + '/exe')
      .split('/')
      .pop();
    const present = readFileSync(root + '/environ', 'utf8')
      .split('\0')
      .includes('HERTZBEAT_TOKEN=' + token);
    expect(present).toBe(upstream);
    evidence(tag + '-' + name, {
      name,
      pid: child.pid,
      exe,
      sha256: sha256(readFileSync(root + '/exe')),
      hasRelayToken: present
    });
    return exe;
  }
  async function stop(eof = false) {
    if (!live()) return;
    if (eof) child.stdin.end();
    else child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 22_000);
    try {
      await closed;
    } finally {
      clearTimeout(timer);
    }
    expect(child.signalCode).not.toBe('SIGKILL');
  }
  return { child, live, ready, stop, identity, closed, has: (regex: RegExp) => regex.test(output) };
}
