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

import { button, evidence, expect, test } from './browser';
import { observe, startCheck, withGuide } from './wizard';

test(
  'receipt • no traffic stays pending and a new check cannot inherit old evidence',
  { tag: '@idle' },
  async ({ page, tag }) => {
    test.setTimeout(200_000);
    await withGuide(page, tag, { id: 'hertzbeat_file_logs', supported: ['logs'] }, async s => {
      await test.step('Wait across two detector polls and verify no Explore link appears', async () => {
        const first = await startCheck(s);
        const waiting = await observe(s, [], first.detectedAt + 1);
        expect(waiting.context.startedAt).toBe(first.context.startedAt);
        await expect(button(page, 'New signal check')).toBeDisabled();
        const retry = button(page, 'Retry detection');
        await expect(retry).toBeVisible({ timeout: 137_000 });
        expect(s.reports.at(-1)?.polling.decision).toBe('manual_retry');
        const polls = s.reports.length;
        await retry.click();
        await expect.poll(() => s.reports.length).toBeGreaterThan(polls);
        expect(s.reports.at(-1)?.context.startedAt).toBe(first.context.startedAt);
        expect(s.reports.every(report => report.signals.logs.status === 'waiting')).toBe(true);
        await expect(button(page, 'New signal check')).toBeEnabled();
        const next = await startCheck(s);
        expect(next.context.startedAt).toBeGreaterThan(waiting.detectedAt);
        await observe(s, []);
        evidence(tag + '-waiting', {
          before: waiting.signals,
          after: next.signals,
          polls,
          deadline: waiting.polling.deadlineAt,
          startedAt: first.context.startedAt,
          restartedAt: next.context.startedAt
        });
      });
    });
  }
);
