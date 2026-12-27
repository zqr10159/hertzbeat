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

import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { alertInvestigationSnapshot, alertReadyRoute } from '../model/alert-investigation-test-fixtures';
import { AlertInvestigationHeader } from './alert-investigation-header';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}));

describe('Alert investigation header', () => {
  afterEach(cleanup);

  it('separates the last verified firing duration and current collection from the selected investigation window', () => {
    const snapshot = alertInvestigationSnapshot();
    const current = {
      checkedAt: 4_712_500,
      collection: { outcome: 'FAILURE' as const, observedAt: 4_705_000 },
      failed: false
    };
    render(
      <AlertInvestigationHeader route={alertReadyRoute()} snapshot={snapshot} current={current} onBack={vi.fn()} />
    );
    const live = screen.getByRole('region', { name: 'alertInvestigation.current.title' });
    expect(live).toHaveAttribute('data-firing', 'true');
    expect(live).toHaveTextContent('alert.status.firing');
    expect(live).toHaveTextContent('1 hr 18 min');
    expect(live).toHaveTextContent('monitorSignals.collection.outcomes.failure');
    expect(live).toHaveTextContent('01:18:25');
    expect(live).toHaveTextContent('01:18:32');
    expect(live).not.toHaveTextContent('00:00:01');
    expect(screen.getByText('alertInvestigation.exactWindow').nextElementSibling).toHaveTextContent('00:00:01');
  });

  it('edits an absolute range in the routed time zone and rejects bounds that miss the trigger', async () => {
    const onWindowChange = vi.fn();
    const snapshot = alertInvestigationSnapshot();
    const anchor = Date.UTC(2026, 11, 27, 13, 6, 13, 59);
    const route = alertReadyRoute();
    route.window = { from: anchor - 900_000, to: anchor + 900_000, timeZone: 'Asia/Shanghai' };
    snapshot.window = { start: route.window.from, end: route.window.to, anchor };
    render(
      <AlertInvestigationHeader route={route} snapshot={snapshot} onWindowChange={onWindowChange} onBack={vi.fn()} />
    );
    fireEvent.click(screen.getByRole('button', { name: /alertInvestigation.exactWindow/ }));
    const start = await screen.findByLabelText('alertInvestigation.range.start');
    const end = screen.getByLabelText('alertInvestigation.range.end');
    expect(start).toHaveValue('2026-12-27T20:51:13.059');
    expect(end).toHaveValue('2026-12-27T21:21:13.059');
    const apply = screen.getByRole('button', { name: 'alertInvestigation.range.apply' });
    fireEvent.change(start, { target: { value: '2026-12-27T21:07:00' } });
    fireEvent.click(apply);
    expect(onWindowChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('alertInvestigation.range.invalid');
    fireEvent.change(start, { target: { value: '2026-12-27T20:00:00.321' } });
    fireEvent.click(apply);
    expect(onWindowChange).toHaveBeenCalledWith({ from: Date.UTC(2026, 11, 27, 12, 0, 0, 321), to: route.window.to });
  });

  it('marks a failed refresh without reusing a historical observation as the latest one', () => {
    const current = { checkedAt: 65_000, failed: true };
    render(
      <AlertInvestigationHeader
        route={alertReadyRoute()}
        snapshot={alertInvestigationSnapshot()}
        current={current}
        onBack={vi.fn()}
      />
    );
    const live = screen.getByRole('region', { name: 'alertInvestigation.current.title' });
    expect(live).toHaveAttribute('data-firing', 'false');
    expect(live).toHaveTextContent('alertInvestigation.current.failed');
    expect(live).not.toHaveTextContent('monitorSignals.collection.outcomes.failure');
    expect(live).not.toHaveTextContent('alertInvestigation.current.duration');
  });

  it('names the linked monitor only when its identity is verified, and refreshes the same window', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert.labels = { instancename: 'gateway-probe', instance: 'user:private@somewhere' };
    const onRefresh = vi.fn();
    const props = { route: alertReadyRoute(), onBack: vi.fn(), onRefresh };
    const { rerender } = render(<AlertInvestigationHeader {...props} snapshot={snapshot} />);
    expect(screen.getByText('gateway-probe')).toBeVisible();
    expect(screen.getByText('checkout')).toBeVisible();
    expect(document.body.innerHTML).not.toContain('private');
    screen.getByRole('button', { name: 'common.refresh' }).click();
    expect(onRefresh).toHaveBeenCalledOnce();
    snapshot.identity = {
      state: 'unavailable',
      reason: 'identity_unavailable',
      source: 'persisted_alert',
      identity: null
    };
    rerender(<AlertInvestigationHeader {...props} snapshot={snapshot} />);
    expect(screen.queryByText('gateway-probe')).toBeNull();
  });

  it.each([
    ['firing', 1_400, 1_800],
    ['acknowledged', 1_400, 1_800],
    ['resolved', 1_400, null],
    ['resolved', 1_400, 1_499],
    ['resolved', 1_600, 1_800]
  ] as const)('omits unproven recovery for %s with start %s and end %s', (status, startAt, endAt) => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert = { ...snapshot.alert, status, startAt, endAt };
    render(<AlertInvestigationHeader route={alertReadyRoute()} snapshot={snapshot} onBack={vi.fn()} />);

    expect(screen.queryByText('alertInvestigation.resolvedAt')).not.toBeInTheDocument();
    expect(screen.queryByText('alertInvestigation.timeToResolve')).not.toBeInTheDocument();
    expect(screen.getByText('alertInvestigation.anchor')).toBeInTheDocument();
    expect(screen.getByText('Latency exceeded')).toBeInTheDocument();
    expect(screen.queryByText('Checkout p95 is high.')).not.toBeInTheDocument();
  });

  it.each([null, 1_500])('keeps a single trigger when onset is %s and preserves subsecond resolution', startAt => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert = { ...snapshot.alert, status: 'resolved', startAt, endAt: 1_650 };
    render(<AlertInvestigationHeader route={alertReadyRoute()} snapshot={snapshot} onBack={vi.fn()} />);

    expect(screen.queryByText('alertInvestigation.startedAt')).not.toBeInTheDocument();
    expect(screen.getAllByText(/00:00:01[.,]500/u)).toHaveLength(1);
    expect(screen.getByText('alertInvestigation.timeToResolve').nextElementSibling).toHaveTextContent('150 ms');
  });

  it.each([
    'HTTP GET https://name:private@example.test/',
    'Authorization: Bearer private',
    'api_key=private',
    'Basic private',
    'session_id=private'
  ])('never paints sensitive content in text or attributes', content => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert = { ...snapshot.alert, summary: null, content };
    render(<AlertInvestigationHeader route={alertReadyRoute()} snapshot={snapshot} onBack={vi.fn()} />);
    expect(document.body.innerHTML).not.toContain('private');
  });

  it('retains the failure detail after an HTTP target while omitting the signed query', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert = {
      ...snapshot.alert,
      summary: null,
      content: 'HTTP GET /cart?token=private returned 503 on attempt #2'
    };
    render(<AlertInvestigationHeader route={alertReadyRoute()} snapshot={snapshot} onBack={vi.fn()} />);
    expect(screen.getByText('HTTP GET /cart returned 503 on attempt #2')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('private');
  });

  it('bounds plain text and never duplicates the alert heading as a message', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert = { ...snapshot.alert, summary: null, content: snapshot.alert.name };
    const props = { route: alertReadyRoute(), onBack: vi.fn() };
    const { rerender } = render(<AlertInvestigationHeader {...props} snapshot={snapshot} />);
    expect(screen.getAllByText('Checkout latency')).toHaveLength(1);

    snapshot.alert.content = '<b>Timeout</b> ' + 'wait '.repeat(200) + 'tail';
    rerender(<AlertInvestigationHeader {...props} snapshot={snapshot} />);
    expect(screen.getByText(/^<b>Timeout<\/b>/u).textContent.length).toBeLessThanOrEqual(200);
    expect(document.querySelector('header b')).toBeNull();
    expect(document.body.innerHTML).not.toContain('tail');
  });

  it('distinguishes the first sample, trigger and recovery and times recovery from the trigger', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.alert = {
      ...snapshot.alert,
      status: 'resolved',
      startAt: 1_100,
      endAt: 92_238,
      summary: null,
      content: 'HTTP GET /quote?region=west&size=large'
    };
    render(<AlertInvestigationHeader route={alertReadyRoute()} snapshot={snapshot} onBack={vi.fn()} />);

    expect(screen.getByText('HTTP GET /quote')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('region=west');
    expect(screen.getByText('alertInvestigation.startedAt').nextElementSibling).toHaveTextContent(/00:00:01[.,]100/u);
    expect(screen.getByText('alertInvestigation.anchor').nextElementSibling).toHaveTextContent(/00:00:01[.,]500/u);
    expect(screen.getByText('alertInvestigation.resolvedAt').nextElementSibling).toHaveTextContent(/00:01:32[.,]238/u);
    expect(screen.getByText('alertInvestigation.timeToResolve').nextElementSibling).toHaveTextContent(
      /1 min 30\.738 s/u
    );
    expect(screen.getByText('alertInvestigation.exactWindow').nextElementSibling).toHaveTextContent('UTC');
  });
});
