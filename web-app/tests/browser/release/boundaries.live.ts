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
import { api, button, capture, evidence, expect, login, request, test } from './browser';
import { platformName } from './sandbox';

type Option = {
  id: string;
  kind: string;
  language?: string;
  framework?: string;
  method?: string;
  environments: string[];
  platforms: string[];
  signals: Record<string, string>;
};

test(
  'wizard • reject unsupported platforms and deployments before render and detection',
  { tag: '@unsupported' },
  async ({ page, tag }) => {
    await login(page, '/observability/integration');
    const { recipes } = await api<{ recipes: Option[] }>(page, '/api/instrumentation/catalog');
    const service = { name: tag, namespace: 'qa', environment: 'acceptance', serviceInstanceId: 'node-' + tag };
    const native = 'linux_' + platformName();
    const outcomes: object[] = [];
    const hostOnly = [
      'nginx',
      'fluent_bit',
      'fluentd',
      'syslog',
      'logstash',
      'vector',
      'powershell',
      'ruby_sdk',
      'rust_sdk',
      'elixir_sdk',
      'cpp_sdk',
      'swift_sdk'
    ];
    const hybrid = [
      'hertzbeat_hybrid_collector',
      'hertzbeat_host_metrics',
      'hertzbeat_prometheus',
      'hertzbeat_file_logs'
    ];
    function payload(id: string, platform: string, environment: string) {
      const recipe = recipes.find(r => r.id === id);
      if (!recipe) throw new Error('Missing recipe ' + id);
      const { kind, language, method, framework } = recipe;
      return {
        schemaVersion: 2,
        recipeId: id,
        sourceKind: kind,
        language,
        method,
        framework,
        service,
        environment,
        platform,
        intakeProfileId: 'server-direct'
      };
    }
    async function reject(id: string, platform: string, environment: string) {
      const selection = payload(id, platform, environment);
      for (const action of ['render', 'detect']) {
        const data = action === 'render' ? selection : { ...selection, startedAt: Date.now() - 100 };
        const r = await request(page, '/api/instrumentation/' + action, 'POST', data);
        const body = (await r.json()) as { code: number; data: unknown; msg: string };
        expect(body, id + ' ' + platform + ' ' + environment + ' ' + action).toEqual({
          code: 1,
          data: null,
          msg: 'instrumentation_v2_selection_invalid'
        });
        outcomes.push({ id, platform, environment, action, code: body.code, error: body.msg });
      }
    }
    await test.step('Use a valid native Hybrid selection as a positive control', async () => {
      for (const id of hybrid) {
        const template = await api<{ recipeId: string; blocks: unknown[] }>(
          page,
          '/api/instrumentation/render',
          'POST',
          payload(id, native, 'vm')
        );
        expect(template.recipeId).toBe(id);
        expect(template.blocks.length).toBeGreaterThan(1);
      }
    });
    await test.step('Reject Windows, macOS and a platform wildcard on the packaged runtime', async () => {
      for (const id of hybrid) {
        const platforms = recipes.find(r => r.id === id)?.platforms;
        expect(platforms?.toSorted()).toEqual(['linux_amd64', 'linux_arm64']);
        for (const os of ['windows_amd64', 'macos_arm64', 'macos_amd64', 'any']) await reject(id, os, 'vm');
      }
    });
    await test.step('Do not offer Host-only recipes in Docker, Kubernetes or on an unlisted CPU', async () => {
      for (const id of hostOnly) {
        const recipe = recipes.find(r => r.id === id);
        expect(recipe?.environments, id).toEqual(['vm']);
        expect(recipe?.platforms, id).toEqual(['linux_arm64']);
        await reject(id, 'linux_arm64', 'kubernetes');
        await reject(id, 'linux_arm64', 'docker');
        await reject(id, 'linux_amd64', 'vm');
      }
      await page.getByTitle('NGINX', { exact: true }).click();
      await expect(button(page, 'Continue')).toBeVisible();
      await expect(button(page, /^(Docker|Kubernetes)$/)).toHaveCount(0);
      await capture(page, tag + '-platform');
      evidence(tag + '-rejections', { native, outcomes });
    });
  }
);
