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
import { observe, sha256, signals, startCheck, withGuide, type Signal } from './wizard';

type Read = {
  arch: string;
  framework: string;
  tag: string;
  protocol: string;
  code: string;
  traceId: string;
  value: number;
  versions: { runtime: string; sdk: string };
};

for (const framework of ['ruby', 'rust', 'cpp', 'swift', 'elixir'] as const) {
  test(
    framework + ' • run the copied Linux SDK example and read its own source',
    { tag: `@${framework}` },
    async ({ page, tag }) => {
      expect(platformName()).toBe('arm64');
      const supported: Signal[] = framework === 'elixir' ? ['traces'] : signals;
      await withGuide(page, tag, { id: framework, recipe: framework + '_sdk', supported }, async s => {
        const initial = await startCheck(s);
        for (const signal of supported) expect(initial.signals[signal].status).toBe('waiting');
        const app = await test.step('Check the reviewed setup and run the copied program in a clean directory', () => {
          const data = python<Read>('sdk', { framework, blocks: s.blocks, service: s.service, token: s.token });
          expect(data).toMatchObject({
            arch: platformName(),
            framework,
            tag,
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
      });
    }
  );
}
