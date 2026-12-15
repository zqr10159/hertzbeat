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
import { expect, test, origin } from './browser';
import { binary, execute, launch, scratch, write } from './program';
import { localPort } from './sandbox';
import { signals, type Session } from './wizard';

export async function withContrib(s: Session, wire: 'http' | 'grpc', run: () => Promise<void>) {
  const tag = s.tag;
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
    await test.step('Verify the external Contrib process and its credential boundary', async () => {
      await child.ready(/Everything is ready|begin running and processing data/);
      child.identity('contrib', tag, s.token, true);
    });
    await run();
    expect(child.live()).toBe(true);
  } finally {
    await child.stop();
  }
}
