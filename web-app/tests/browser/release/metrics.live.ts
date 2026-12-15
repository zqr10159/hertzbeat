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

import { createServer } from 'node:http';
import { once } from 'node:events';
import { evidence, expect, test } from './browser';
import { edge } from './managed';
import { prove, read, scrapeSeries } from './readback';
import { observe, startCheck, withGuide, type Session } from './wizard';

async function hostMetrics(s: Session, phase: string) {
  const d = await observe(s, ['metrics']);
  const id = s.tag + '-' + phase;
  const all = await read(s, id + '-all', d, { signal: 'metrics' });
  const cpu = { signal: 'metrics' as const, metric: 'system_cpu_logical_count', last: false };
  const rows = await read(s, id + '-cpu', d, cpu);
  const count = Number(rows[0].greptime_value);
  expect(Number.isInteger(count)).toBe(true);
  expect(count).toBeGreaterThan(0);
  expect(all.length).toBeGreaterThan(1);
  const memory = await read(s, id + '-memory', d, {
    signal: 'metrics',
    metric: 'system_memory_usage_bytes',
    last: false
  });
  expect(memory.some(x => Number(x.greptime_value) > 0)).toBe(true);
  await prove(s, d, [{ ...cpu, value: count }], phase);
  return count;
}

test('Hybrid • real host CPU and memory in both JVM sessions', { tag: '@host' }, async ({ page, tag }) => {
  test.setTimeout(290_000);
  await withGuide(page, tag, { id: 'hertzbeat_host_metrics', supported: ['metrics'] }, async s => {
    const collector = edge(s);
    try {
      await startCheck(s);
      await collector.start();
      const count = await test.step('Verify host CPU and memory', () => hostMetrics(s, 'initial'));
      await collector.stop();
      await startCheck(s);
      await collector.start();
      const after = await test.step('Verify new samples and a stable logical CPU count', () =>
        hostMetrics(s, 'resumed'));
      expect(count).toBe(after);
    } finally {
      await collector.stop();
    }
  });
});

async function health(s: Session, up: number) {
  const phase = up ? 'empty' : 'unreachable';
  const results = () => scrapeSeries(s.service);
  await expect
    .poll(async () => (await results()).rows.find(x => x.table_name === 'up')?.greptime_value, {
      timeout: 30_000,
      intervals: [500, 1500, 3000]
    })
    .toBe(up);
  const d = await observe(s, [], Date.now() + 2000);
  const data = await results();
  expect(data.rows.every(row => row.table_name === 'up' || String(row.table_name).startsWith('scrape_'))).toBe(true);
  evidence(s.tag + '-' + phase, { ...data, signals: d.signals });
}

test(
  'Hybrid • Prometheus excludes exporter health and empty scrapes, receives business samples across restart',
  { tag: '@prometheus' },
  async ({ page, tag }) => {
    test.setTimeout(340_000);
    await withGuide(
      page,
      tag,
      { id: 'hertzbeat_prometheus', supported: ['metrics'], instance: '127.0.0.1:19502' },
      async s => {
        const collector = edge(s);
        const metric = 'release_' + tag.replaceAll('-', '_') + '_orders';
        const requests: { path?: string; agent?: string; at: number; value?: number }[] = [];
        let value: number | undefined;
        const server = createServer((req, res) => {
          requests.push({ path: req.url, agent: req.headers['user-agent'], at: Date.now(), value });
          res.writeHead(req.url === '/metrics' ? 200 : 404, { 'Content-Type': 'text/plain; version=0.0.4' });
          res.end(
            value === undefined ? '# No samples\n' : `# TYPE ${metric} gauge\n${metric}{order="${tag}"} ${value}\n`
          );
        });
        const verify = async (phase: string, next: number) => {
          value = next;
          const d = await observe(s, ['metrics']);
          expect(requests.some(r => r.path === '/metrics' && r.value === next && r.at >= d.context.startedAt)).toBe(
            true
          );
          await prove(s, d, [{ signal: 'metrics', metric, value: next }], phase);
        };
        try {
          await startCheck(s);
          await collector.start();
          await test.step('Reject failed scrapes with up=0', async () => {
            await health(s, 0);
            expect(collector.failure(/Failed to scrape Prometheus endpoint/)).toBe(true);
          });
          await test.step('Reject an empty exporter even with up=1', async () => {
            server.listen(19502, '127.0.0.1');
            await once(server, 'listening');
            await health(s, 1);
            expect(requests.some(x => x.value === undefined)).toBe(true);
          });
          await test.step('Expose a uniquely named gauge and read back its exact value', () =>
            verify('business', 6581));
          await collector.stop();
          value = 6729;
          await startCheck(s);
          await collector.start();
          await test.step('Require a new scrape with a different value', () => verify('restarted', 6729));
          evidence(tag + '-scrapes', { metric, requests });
        } finally {
          try {
            await collector.stop();
          } finally {
            if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
          }
        }
      }
    );
  }
);
