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
import { prove, query, scrapeSeries, windowOf, type Sample } from './readback';
import { platformName } from './sandbox';
import { observe, signals, startCheck, withGuide, type Selection, type Session, type Signal } from './wizard';

const apps = [
  ['java', 'java', 'Java JAR', 'java_java_jar_zero_code'],
  ['spring', 'java', 'Spring Boot', 'java_spring_boot_zero_code'],
  ['node', 'nodejs', 'Node.js', 'nodejs_nodejs_zero_code'],
  ['express', 'nodejs', 'Express', 'nodejs_express_zero_code'],
  ['dotnet', 'dotnet', 'ASP.NET Core', 'dotnet_aspnet_core_zero_code'],
  ['go', 'go', 'Official SDK', 'go_go_generic_sdk'],
  ['php', 'php', 'PHP', 'php_php_generic_zero_code'],
  ['laravel', 'php', 'Laravel', 'php_laravel_zero_code'],
  ['flask', 'python', 'Flask', 'python_flask_zero_code'],
  ['django', 'python', 'Django', 'python_django_zero_code']
] as const;

type Runtime = {
  arch: string;
  tag: string;
  framework: string;
  versions: Record<string, unknown>;
  traceId: string | null;
  protocol: string;
};
async function runApplication(s: Session, framework: string, grpc: boolean) {
  const result = await python<Runtime>('workload', {
    framework,
    blocks: s.blocks,
    service: s.service,
    token: s.token,
    grpc
  });
  expect(result).toMatchObject({
    arch: platformName(),
    tag: s.tag,
    framework,
    protocol: grpc ? 'grpc' : 'http/protobuf'
  });
  expect(Object.keys(result.versions).length).toBeGreaterThan(0);
  if (s.selection.id !== 'python') expect(result.traceId).toMatch(/^[0-9a-f]{32}$/);
  evidence(s.tag + '-runtime', result);
  return result;
}

function received(id: string): Signal[] {
  if (id === 'nodejs') return ['metrics', 'traces'];
  if (id === 'php') return ['traces'];
  return signals;
}

async function application(s: Session, framework: string, grpc: boolean) {
  const id = s.selection.id;
  const all = received(id);
  await startCheck(s);
  const result = await test.step('Launch the copied exporter and application, propagate one order', () =>
    runApplication(s, framework, grpc));
  const d = await observe(s, all);
  let traceId = result.traceId;
  const samples: Sample[] = [];
  if (all.includes('logs')) {
    const marker =
      id === 'dotnet'
        ? 'Shipped {Order}'
        : 'Shipped ' + s.tag + (id === 'go' ? ' ' + String(result.versions.value) + ' bytes' : '');
    const { rows } = await query(s.service, windowOf(d), { signal: 'logs' });
    const log = rows.find(row => String(row.body).includes(marker) && row.trace_id);
    expect(log).toBeTruthy();
    if (id === 'dotnet') expect(log!.log_attributes).toMatchObject({ Order: s.tag });
    if (!traceId) traceId = String(log!.trace_id);
    expect(log!.trace_id).toBe(traceId);
    samples.push({ signal: 'logs', marker, traceId });
  }
  expect(traceId).toMatch(/^[0-9a-f]{32}$/);
  samples.push({ signal: 'traces', marker: s.tag, traceId: traceId!, detail: true });
  if (id === 'go') {
    samples.push({ signal: 'metrics', metric: 'hb_order_response_size', value: Number(result.versions.value) });
  } else if (all.includes('metrics')) {
    const { rows } = await scrapeSeries(s.service);
    const names = Array.from(new Set(rows.map(row => String(row.table_name))));
    evidence(s.tag + '-series', { names });
    const metric = names.find(name =>
      /^http_(?:server|client)_(?:request_)?duration_(?:seconds|milliseconds)_count$/.test(name)
    );
    expect(metric, 'No HTTP duration count for this order').toBeDefined();
    samples.push({ signal: 'metrics', metric, value: 1, last: false });
  }
  await prove(s, d, samples);
}

for (const [framework, id, choice, recipe] of apps) {
  for (const wire of ['http', 'grpc']) {
    test(choice + ' • real application via ' + wire, { tag: `@${framework}-${wire}` }, async ({ page, tag }) => {
      const grpcOnly = wire === 'grpc';
      const preview: Signal[] =
        id === 'python' || (platformName() === 'amd64' && ['go', 'dotnet'].includes(id)) ? ['logs'] : [];
      const selection: Selection = {
        id,
        choice,
        recipe,
        grpcOnly,
        preview,
        supported: received(id).filter(signal => !preview.includes(signal))
      };
      await withGuide(page, tag, selection, s => application(s, framework, grpcOnly));
    });
  }
}
