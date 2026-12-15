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
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evidence, expect, test } from './browser';
import { binary, execute, scratch } from './program';
import { prove } from './readback';
import { localPort } from './sandbox';
import { observe, sha256, signals, startCheck, withGuide, type Session, type Signal } from './wizard';

// The launch arguments must equal the copied command, including the signal URL and
// quoted OTLP attributes. Never evaluate a shell program received over HTTP.
function invocation(s: Session, signal: Signal, grpc: boolean) {
  const args = [
    signal,
    ...(grpc ? [] : ['--otlp-http', '--otlp-http-url-path', '/api/otlp/v1/' + signal]),
    '--otlp-insecure',
    '--otlp-endpoint',
    '127.0.0.1:' + localPort(grpc ? 'GRPC' : 'HTTP'),
    '--otlp-header',
    'Authorization="Bearer ' + s.token + '"',
    '--service',
    s.service.name,
    '--otlp-attributes',
    'service.namespace="' + s.service.namespace + '"',
    '--otlp-attributes',
    'deployment.environment.name="' + s.service.environment + '"',
    '--otlp-attributes',
    'service.instance.id="' + s.service.serviceInstanceId + '"',
    '--' + signal,
    '1',
    ...(signal === 'metrics' ? ['--otlp-metric-name', 'gen'] : [])
  ];
  const quoted = args
    .map((v, i) => (i === 0 || v.startsWith('--') || v === '1' || v === 'gen' ? v : "'" + v + "'"))
    .join(' ');
  const command = './.hertzbeat-telemetrygen/telemetrygen ' + quoted + ' ';
  expect(s.blocks['send_' + signal].includes(command)).toBe(true);
  return args;
}

for (const protocol of ['http', 'grpc']) {
  test('Quick start • actual telemetrygen via ' + protocol, { tag: `@quick-${protocol}` }, async ({ page, tag }) => {
    const grpc = protocol === 'grpc';
    await withGuide(
      page,
      tag,
      { id: 'quick_start', recipe: 'opentelemetry_telemetrygen', grpcOnly: grpc, supported: signals },
      async s => {
        const dir = scratch(tag),
          tools = binary('CLIENTS');
        const dest = join(dir, '.hertzbeat-telemetrygen');
        const bin = join(dest, 'telemetrygen');
        const mod = 'github.com/open-telemetry/opentelemetry-collector-contrib/cmd/telemetrygen';
        await test.step('Verify the pinned install command and actual module in the binary', () => {
          expect(s.blocks.install_telemetrygen).toBe(
            'GOBIN="$PWD/.hertzbeat-telemetrygen" go install ' + mod + '@v0.167.0'
          );
          mkdirSync(dest);
          copyFileSync(join(tools, 'telemetrygen'), bin);
          const metadata = execute(dir, join(tools, 'go/bin/go'), ['version', '-m', bin]).split('\n');
          expect(metadata[0]).toContain('go1.27.5');
          expect(metadata[2]).toContain('mod\t' + mod + '\tv0.167.0\t');
          evidence(tag + '-telemetrygen', { module: metadata[2], sha256: sha256(readFileSync(bin)) });
        });
        await startCheck(s);
        for (const signal of signals) {
          await test.step('Send the copied ' + signal + ' arguments to HertzBeat Server', () => {
            execute(dir, bin, invocation(s, signal, grpc));
          });
        }
        await prove(s, await observe(s, signals), [
          { signal: 'metrics', metric: 'gen', value: 0 },
          { signal: 'logs', marker: 'the message' },
          { signal: 'traces', marker: 'lets-go' }
        ]);
      }
    );
  });
}
