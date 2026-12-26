/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { comparableVersions, initialVersionPair, versionDiffUrl } from './service-version-comparison';

describe('service version choices', () => {
  it('only offers reported versions accepted by the comparison endpoint', () => {
    const longest = 'v'.repeat(128);

    expect(comparableVersions(['1.2.0', '', '   ', '1.2\nrc', '1.2\u0085rc', longest + 'x', longest, '1.2.0'])).toEqual(
      ['1.2.0', longest]
    );
  });

  it('keeps the map default and compares a selected release against the next older observation when available', () => {
    const versions = ['v3', 'v2', 'v1'];
    expect(initialVersionPair(versions)).toEqual({ baseline: 'v2', comparison: 'v3' });
    expect(initialVersionPair(versions, 'v2')).toEqual({ baseline: 'v1', comparison: 'v2' });
    expect(initialVersionPair(versions, 'v1')).toEqual({ baseline: 'v3', comparison: 'v1' });
    expect(initialVersionPair(versions, 'unobserved')).toEqual({ baseline: 'v2', comparison: 'v3' });
    expect(initialVersionPair(['v1'])).toBeUndefined();
    expect(initialVersionPair([])).toBeUndefined();
  });

  it('renders only absolute HTTPS diffs without credentials, query strings or fragments', () => {
    const diff = 'https://git.example.com/org/project/-/compare/baseline...candidate';
    expect(versionDiffUrl(diff)).toBe(diff);
    for (const unsafe of [
      undefined,
      'invalid',
      'javascript:void(0)',
      'https:relative',
      '//example.org',
      'http://example.org',
      'https://name:password@example.org',
      diff + '?key=value',
      diff + '#key'
    ]) {
      expect(versionDiffUrl(unsafe)).toBeUndefined();
    }
  });
});
