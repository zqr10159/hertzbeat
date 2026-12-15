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
import { evidence, expect, test } from './browser';
import { python } from './managed';
import { prove, type Sample } from './readback';
import { platformName } from './sandbox';
import { observe, sha256, signals, startCheck, withGuide, type Signal, type Session } from './wizard';

import { withContrib } from './contrib';
type Read = {
  anonymous: boolean;
  arch: string;
  framework: string;
  tag: string;
  protocol: string;
  code: string;
  traceId: string;
  value: number;
  versions: { runtime: string; sdk: string };
};

async function runExample(s: Session, framework: string, supported: Signal[]) {
  const { tag } = s;
  const anonymous = s.selection.anonymousCollector === true;
  const initial = await startCheck(s);
  for (const signal of supported) expect(initial.signals[signal].status).toBe('waiting');
  const app = await test.step('Check the reviewed setup and run the copied program in a clean directory', async () => {
    const data = await python<Read>('sdk', {
      framework,
      blocks: s.blocks,
      service: s.service,
      token: s.token,
      anonymous
    });
    expect(data).toMatchObject({
      arch: platformName(),
      framework,
      tag,
      anonymous,
      protocol: 'http/protobuf',
      code: sha256(s.blocks.sdk_example),
      value: Buffer.byteLength(s.blocks.sdk_example)
    });
    expect(data.traceId).toMatch(/^[a-f0-9]{32}$/);
    expect(data.versions.sdk).toMatch(/^\d+\.\d+\.\d+$/);
    evidence(tag + '-runtime', data);
    return data;
  });
  const { traceId, value } = app;
  const items: Sample[] = [{ signal: 'traces', marker: 'checkout-' + tag, traceId, detail: true }];
  if (framework !== 'elixir')
    items.push(
      { signal: 'logs', marker: `read-${tag} ${value} bytes`, traceId },
      { signal: 'metrics', metric: 'checkout_source_size', value }
    );
  await prove(s, await observe(s, supported), items);
}

for (const framework of ['ruby', 'rust', 'cpp', 'swift', 'elixir'] as const) {
  test(
    framework + ' • run the copied Linux SDK example and read its own source',
    { tag: `@${framework}` },
    async ({ page, tag }) => {
      expect(platformName()).toBe('arm64');
      const supported: Signal[] = framework === 'elixir' ? ['traces'] : signals;
      await withGuide(page, tag, { id: framework, recipe: framework + '_sdk', supported }, s =>
        runExample(s, framework, supported)
      );
    }
  );
}

test(
  'swift • run the copied header-free SDK through an authenticated external Collector',
  { tag: '@swift-external' },
  async ({ page, tag }) => {
    test.setTimeout(240_000);
    expect(platformName()).toBe('arm64');
    await withGuide(page, tag + '-egress', { id: 'opentelemetry_collector', supported: signals }, async relay => {
      await withContrib(relay, 'http', async () => {
        const client = await page.context().newPage();
        const issued: string[] = [];
        client.on('request', r => {
          if (new URL(r.url()).pathname === '/api/account/token/generate') issued.push(r.method());
        });
        try {
          await withGuide(
            client,
            tag,
            { id: 'swift', recipe: 'swift_sdk', supported: signals, anonymousCollector: true },
            async sdk => {
              expect(sdk.token).toBe('');
              expect(Object.values(sdk.blocks).some(b => b.includes(relay.token))).toBe(false);
              await runExample(sdk, 'swift', signals);
              expect(issued).toEqual([]);
            }
          );
        } finally {
          await client.close();
        }
      });
    });
  }
);
