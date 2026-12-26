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

import { describe, expect, it } from 'vitest';
import { suggestedProvider } from '@/shared/service-catalog/delivery-url';
import { deliverySuggestions } from './delivery-review';
import type { DeliverySettings } from './delivery-settings';

const repo = 'https://code.example.com/team/shop';
const run = 'https://ci.example.com/job/publish';
const event = { version: 'v3', repositoryUrl: repo, pipelineId: 'publish', runUrl: run + '/27' };
const empty: DeliverySettings = { locations: [], pipelines: [], fingerprints: [], suggestions: [] };

describe('deployment review', () => {
  it('combines catalog metadata and the selected rollout without changing either one', () => {
    const catalog = { ...empty, suggestions: [{ repositoryUrl: repo, paths: ['shop/**'] }], fingerprints: ['publish'] };
    const review = deliverySuggestions(catalog, event);
    expect(review.suggestions).toEqual(catalog.suggestions);
    expect(review.pipelines).toEqual([{ id: 'publish', observed: event.runUrl, url: run }]);
    expect(catalog.pipelines).toHaveLength(0);
    expect(suggestedProvider(repo)).toBe('git');
    expect(suggestedProvider('https://github.com/owner/name')).toBe('github');
    expect(suggestedProvider('https://gitlab.com.evil.example/team/cart')).toBe('git');
  });

  it('never widens a confirmed path and flags out-of-scope job or deployment links separately', () => {
    const settings = { ...empty, pipelines: [{ id: 'publish', url: run }] };
    expect(deliverySuggestions(settings, event).pipelines).toHaveLength(0);
    for (const field of ['runUrl', 'jobUrl', 'deploymentUrl']) {
      const observed = run + '-other/27';
      const { pipelines } = deliverySuggestions(settings, { ...event, [field]: observed });
      expect(pipelines).toEqual([{ id: 'publish', originalId: 'publish', url: run, observed }]);
    }
  });

  it('excludes malformed values and never suggests a host-wide scope for a numeric root path', () => {
    const invalid = 'https://test.example.com/jobs?token=secret';
    expect(deliverySuggestions(empty, { ...event, runUrl: invalid, repositoryUrl: invalid })).toMatchObject({
      suggestions: [],
      pipelines: [{ id: 'publish', url: '' }]
    });
    const runUrl = 'https://ci.example.com/12';
    expect(deliverySuggestions(empty, { ...event, runUrl }).pipelines[0]?.url).toBe(runUrl);
  });
});
