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

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

import type { RuntimeStatusViewModel } from '@/features/runtime-status';
import { ShellStatusSpine } from './shell-status-spine';

const t = ((key: string, options?: Record<string, unknown>) =>
  options ? `${key}:${Object.values(options).join('|')}` : key) as TFunction;

type Snapshot = NonNullable<RuntimeStatusViewModel['snapshot']>;
const healthy: Snapshot = {
  observedAt: '2026-07-22T01:02:03Z',
  server: { status: 'available', errorCode: null },
  storage: { kind: 'greptime', status: 'available', errorCode: null },
  collectors: {
    status: 'available',
    total: 3,
    online: 3,
    runtimeHealthy: 1,
    lastReportedAt: '2026-07-22T01:02:00Z',
    errorCode: null
  }
};

function status(runtime: RuntimeStatusViewModel) {
  return (
    <MemoryRouter>
      <ShellStatusSpine locale="en-US" t={t} runtime={runtime} />
    </MemoryRouter>
  );
}

function details(id: string) {
  return screen.getByRole('group', { name: 'shell.status.details:shell.status.' + id });
}

describe('ShellStatusSpine', () => {
  afterEach(cleanup);

  it('shows one pending summary in the footer before the first snapshot', () => {
    render(<ShellStatusSpine locale="en-US" t={t} runtime={{ state: 'loading', snapshot: null }} />);
    const trigger = within(screen.getByRole('contentinfo')).getByRole('button');
    expect(trigger).toHaveAttribute('data-status', 'loading');
    expect(trigger).toHaveTextContent('shell.status.state.loading');
  });

  it('shows green only for three confirmed available components and updates the open details', () => {
    const { rerender } = render(status({ state: 'ready', snapshot: healthy }));
    const trigger = screen.getByRole('button');
    expect(trigger).toHaveAttribute('data-status', 'available');
    expect(trigger).toHaveTextContent('shell.status.healthy');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole('dialog')).toHaveTextContent('shell.status.currentStatusObservedAt:');
    expect(details('collector')).toHaveTextContent('shell.status.collectorLastReportedAt:');
    expect(details('collector')).toHaveTextContent('shell.status.collectorOnlineCount:3|3');
    expect(details('collector')).toHaveTextContent('shell.status.collectorRuntimeHealthyCount:1');
    expect(details('server')).not.toHaveTextContent('shell.status.collectorLastReportedAt:');

    rerender(status({ state: 'ready', snapshot: { ...healthy, server: { status: 'unknown', errorCode: null } } }));
    expect(trigger).toHaveAttribute('data-status', 'unknown');
    expect(trigger).toHaveTextContent('shell.status.state.unknown');
    expect(details('server')).toHaveTextContent('shell.status.state.unknown');
    expect(details('server')).toHaveTextContent('shell.status.reason.unknown');
    expect(details('greptime')).not.toHaveTextContent('shell.status.reason.unknown');
    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps touch activation open through synthesized hover and focus, then closes on the next tap', () => {
    render(status({ state: 'ready', snapshot: healthy }));
    const trigger = screen.getByRole('button');
    function tap() {
      fireEvent.touchStart(trigger);
      fireEvent.touchEnd(trigger);
      fireEvent.mouseEnter(trigger);
      act(() => trigger.focus());
      fireEvent.click(trigger);
      fireEvent.mouseLeave(trigger);
    }
    tap();
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(screen.getAllByRole('group')).toHaveLength(3);
    tap();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['server', '/settings/system'],
    ['greptime', '/settings/deployment'],
    ['collector', '/settings/collectors']
  ])('keeps the %s management link reachable on focus and activation', (id, path) => {
    const snapshot: Snapshot = {
      ...healthy,
      storage: { ...healthy.storage, status: 'degraded', errorCode: 'storage_query_failed' }
    };
    render(status({ state: 'ready', snapshot }));
    const trigger = screen.getByRole('button');
    expect(trigger).toHaveAttribute('data-status', 'degraded');
    expect(trigger).toHaveTextContent('shell.status.issue');
    act(() => trigger.focus());
    expect(trigger).toHaveFocus();
    expect(details('greptime')).toHaveTextContent('shell.status.reason.storage_query_failed');
    expect(details('server')).toHaveTextContent('shell.status.state.available');
    const link = within(details(id)).getByRole('link');
    expect(link).toHaveAttribute('href', path);
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    act(() => link.focus());
    fireEvent.keyDown(link, { key: 'Escape' });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a server failure even when storage is unknown and closes when focus leaves', () => {
    const snapshot: Snapshot = {
      ...healthy,
      server: { status: 'unavailable', errorCode: 'server_unavailable' },
      storage: { ...healthy.storage, status: 'unknown' }
    };
    render(status({ state: 'ready', snapshot }));
    const trigger = screen.getByRole('button');
    expect(trigger).toHaveAttribute('data-status', 'unavailable');
    fireEvent.click(trigger);
    expect(details('server')).toHaveTextContent('shell.status.reason.server_unavailable');
    expect(details('greptime')).toHaveTextContent('shell.status.state.unknown');
    act(() => screen.getByRole('dialog').blur());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each(['permission', 'contract', 'unavailable', 'error'] as const)(
    'replaces a previously healthy reading on %s failure without claiming a component outage',
    failure => {
      const { rerender } = render(status({ state: 'ready', snapshot: healthy }));
      const trigger = screen.getByRole('button');
      fireEvent.click(trigger);
      rerender(status({ state: 'request-failed', snapshot: null, failure }));
      expect(trigger).toHaveAttribute('data-status', 'request-failed');
      expect(trigger).toHaveTextContent('shell.status.failed');
      expect(screen.getByRole('dialog')).toHaveTextContent('shell.status.request.' + failure);
      expect(screen.getAllByText('shell.status.state.unknown')).toHaveLength(3);
      expect(screen.queryByText(/shell\.status\.(reason|collectorOnlineCount|collectorNotReported)/)).toBeNull();
      fireEvent.click(trigger);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
  );

  it('explains partial and empty Collector inventories without inferring a missing report for an online runtime', () => {
    const collectors: Snapshot['collectors'] = {
      status: 'degraded',
      total: 2,
      online: 1,
      runtimeHealthy: 1,
      lastReportedAt: null,
      errorCode: 'collector_status_unavailable'
    };
    const { rerender } = render(status({ state: 'ready', snapshot: { ...healthy, collectors } }));
    const trigger = screen.getByRole('button');
    expect(trigger).toHaveAttribute('data-status', 'degraded');
    fireEvent.click(trigger);
    expect(details('collector')).toHaveTextContent('shell.status.collectorOfflineCount:1');
    expect(details('collector')).toHaveTextContent('shell.status.collectorOnlineCount:2|1');
    expect(details('collector')).not.toHaveTextContent('shell.status.collectorNotReported');
    expect(details('collector')).not.toHaveTextContent('shell.status.reason.collector_status_unavailable');

    const empty = { ...collectors, total: 0, online: 0, runtimeHealthy: 0 };
    rerender(status({ state: 'ready', snapshot: { ...healthy, collectors: empty } }));
    expect(details('collector')).toHaveTextContent('shell.status.collectorNotReported');
    expect(details('collector')).toHaveTextContent('shell.status.reason.collector_status_unavailable');

    const embedded = { ...healthy.collectors, total: 1, online: 1, lastReportedAt: null };
    rerender(status({ state: 'ready', snapshot: { ...healthy, collectors: embedded } }));
    expect(trigger).toHaveAttribute('data-status', 'available');
    expect(details('collector')).not.toHaveTextContent('shell.status.collectorNotReported');
  });
});
