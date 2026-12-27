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

import appStyles from '../../app/styles.css?raw';
import shellStyles from './hertzbeat-shell-status.module.css?raw';

describe('shell runtime status style contract', () => {
  it('defines globally resolvable status tokens without adding raw colors to the shell component', () => {
    expect(appStyles).toMatch(/--hb-status-loading:\s*var\(--hb-status-unknown\)/);
    const lightTheme = appStyles.match(/:root\[data-theme='default'\][^{]*\{[^}]*\}/)?.[0] ?? '';
    for (const status of ['available', 'degraded', 'unavailable']) {
      expect(appStyles).toMatch(new RegExp(`--hb-status-${status}:\\s*#[\\da-f]{6}`, 'i'));
      expect(lightTheme).toMatch(new RegExp(`--hb-status-${status}:\\s*#[\\da-f]{6}`, 'i'));
    }
    expect(appStyles).not.toMatch(/--hb-status-(?:available|degraded|unavailable):\s*var\(--ant-/);
    expect(shellStyles).not.toMatch(/#[\da-f]{3,8}|rgb\(|hsl\(/i);
  });

  it('uses green only for available and red for issues, unknown or a failed request', () => {
    expect(shellStyles).toMatch(/data-status='available'[^{}]*\{\s*--status-color: var\(--hb-status-available\)/);
    expect(shellStyles.match(/var\(--hb-status-available\)/g)).toHaveLength(1);
    for (const status of ['degraded', 'unavailable', 'unknown', 'request-failed']) {
      const rule = shellStyles.split(".statusSlot[data-status='" + status + "']")[1]?.split('}')[0];
      expect(rule).toContain('--status-color: var(--hb-status-unavailable)');
    }
  });

  it('distinguishes loading from an unknown steady state', () => {
    expect(shellStyles).toMatch(/data-status='loading'[^{}]*\{[^}]*dashed var\(--hb-status-loading\)/);
    expect(shellStyles).toMatch(/\.statusDot\s*\{[^}]*background: var\(--status-color, var\(--hb-status-unknown\)/);
  });

  it('aligns one unboxed trigger to the right edge of a thin, full-width footer in document flow', () => {
    const footer = shellStyles.match(/\.statusBar\s*\{[^}]*\}/)?.[0] ?? '';
    expect(footer).toContain('position: relative');
    expect(footer).not.toMatch(/position: (sticky|fixed|absolute)/);
    expect(footer).toContain('justify-content: flex-end');
    expect(footer).toContain('height: var(--hb-shell-status-height)');
    expect(footer).toContain('border-top: 1px solid var(--hb-border-subtle)');
    expect(footer).toContain('background: var(--hb-bg-canvas)');
    const trigger = shellStyles.match(/\.statusSlot\s*\{[^}]*\}/)?.[0] ?? '';
    expect(trigger).toContain('border: 0');
    expect(trigger).toContain('background: transparent');
    expect(trigger).not.toContain('border-radius:');
    expect(shellStyles).toMatch(/\.statusDot\s*\{[^}]*width: 8px;\s*height: 8px/);
  });

  it('keeps focus visible and the details scrollable above the footer', () => {
    expect(shellStyles).toMatch(/\.statusSlot:focus-visible[^{]*\{[^}]*outline: 2px solid var\(--hb-focus-ring\)/);
    const overview = shellStyles.match(/\.statusOverview\s*\{[^}]*\}/)?.[0] ?? '';
    expect(overview).toContain('bottom: 100%');
    expect(overview).toContain('max-height:');
    expect(overview).toContain('overflow-y: auto');
    expect(overview).toContain('100vw');
    expect(shellStyles).toMatch(/\.statusPopoverEvidence\s*\{[^}]*display: grid[^}]*list-style: none/);
  });
});
