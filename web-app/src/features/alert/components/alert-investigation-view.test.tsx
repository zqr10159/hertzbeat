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

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAlertInvestigationPersesResults } from '../model/alert-investigation-perses-model';
import { alertErrorSample } from '../model/alert-error-sample';
import { alertInvestigationSnapshot, alertReadyRoute } from '../model/alert-investigation-test-fixtures';
import { AlertInvestigationView } from './alert-investigation-view';

const runtime = vi.hoisted(() => ({ logs: vi.fn(), metrics: vi.fn() }));

vi.mock('@/platform/perses', async importOriginal => ({
  ...(await importOriginal<typeof import('@/platform/perses')>()),
  HertzBeatLogsTableResult: (props: { ariaLabel: string }) => {
    runtime.logs(props);
    return <div data-testid="perses-logs">{props.ariaLabel}</div>;
  },
  HertzBeatMetricTimeSeriesResult: (props: { ariaLabel: string }) => {
    runtime.metrics(props);
    return <div data-testid="perses-metric">{props.ariaLabel}</div>;
  }
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { version?: string }) => (options?.version ? key + ' ' + options.version : key)
  })
}));

describe('AlertInvestigationView', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('opens a single evidence tab without rendering the unavailable or unrelated panels', () => {
    const snapshot = alertInvestigationSnapshot();
    const openChanges = vi.fn();
    render(
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenChanges={openChanges}
        changeEvidence={<span>2.4.1</span>}
        onOpenLog={vi.fn()}
        onOpenTrace={vi.fn()}
      />
    );

    expect(screen.queryByRole('main')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(runtime.logs).toHaveBeenCalledWith(
      expect.objectContaining({ ariaLabel: 'alertInvestigation.logs.records', preserveLogOrder: true })
    );
    expect(screen.getByRole('tab', { name: /sections.logs/u })).toHaveAttribute('aria-selected', 'true');
    expect(runtime.metrics).not.toHaveBeenCalled();
    const changes = screen.getByRole('region', { name: 'services.changes.title' });
    expect(changes).toHaveTextContent('2.4.1');
    expect(screen.getByText(/00:00:01[.,]500/u)).toHaveTextContent('UTC');
    fireEvent.click(within(changes).getByRole('button', { name: 'services.openChanges' }));
    expect(openChanges).toHaveBeenCalledOnce();
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    expect(screen.getByTestId('perses-logs')).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: /sections.metrics/u }));
    expect(document.querySelector('[data-alert-investigation="true"]')).toBeInTheDocument();
    expect(screen.getAllByTestId('perses-metric')).toHaveLength(1);

    expect(runtime.logs).toHaveBeenCalledWith(
      expect.objectContaining({ logDisplay: expect.objectContaining({ timeZone: 'UTC' }) })
    );
  });

  it('keeps one focusable evidence tab and labels the mounted panel after keyboard navigation', () => {
    const snapshot = alertInvestigationSnapshot();
    render(
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenTrace={vi.fn()}
        onOpenLog={vi.fn()}
      />
    );
    const tabs = within(screen.getByRole('tablist', { name: 'alertInvestigation.availability' })).getAllByRole('tab');
    const check = (index: number) => {
      const current = tabs[index]!;
      const panel = screen.getByRole('tabpanel');
      expect(current).toHaveFocus();
      expect(tabs.filter(tab => tab.tabIndex === 0)).toEqual([current]);
      expect(current).toHaveAttribute('aria-selected', 'true');
      expect(current).toHaveAttribute('aria-controls', panel.id);
      expect(panel).toHaveAttribute('aria-labelledby', current.id);
    };
    tabs[0]!.focus();
    check(0);
    for (const [from, key, to] of [
      [0, 'ArrowLeft', 4],
      [4, 'ArrowRight', 0],
      [0, 'End', 4],
      [4, 'Home', 0],
      [0, 'ArrowRight', 1]
    ] as const) {
      fireEvent.keyDown(tabs[from]!, { key });
      check(to);
    }
    expect(screen.queryByTestId('perses-logs')).toBeNull();
  });

  it('excludes a later failure from the alert shortcut while keeping every log in the investigation', () => {
    const snapshot = alertInvestigationSnapshot();
    const row = snapshot.logs.records[0]!;
    const late = { ...row, logRecordUid: 'late', timeUnixNano: '1501000000' };
    snapshot.alert = { ...snapshot.alert, status: 'resolved', endAt: 1501 };
    snapshot.logs.records = [late];
    expect(alertErrorSample(snapshot)).toBeUndefined();
    const earlier = { ...row, logRecordUid: 'earlier', timeUnixNano: '1495000000' };
    snapshot.logs.records.push(earlier);
    expect(alertErrorSample(snapshot)?.record).toBe(earlier);
    expect(snapshot.logs.records).toEqual([late, earlier]);
    snapshot.alert.status = 'firing';
    expect(alertErrorSample(snapshot)?.record).toBe(late);
    snapshot.alert = { ...snapshot.alert, status: 'resolved', endAt: 1499 };
    expect(alertErrorSample(snapshot)?.record).toBe(late);
  });

  it('keeps the error closest to the trigger and both collection results visible after a recovery', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.metrics = { ...snapshot.metrics, state: 'unavailable', reason: 'query_strategy_unavailable', series: [] };
    const original = snapshot.logs.records[0]!;
    const focused = {
      ...original,
      logRecordUid: 'trigger',
      timeUnixNano: '1499000000',
      attributes: { 'exception.type': 'example.QuoteFailure', 'http.response.status_code': '500' },
      resourceAttributes: { 'service.version': '2.8.0' },
      body: 'token=do-not-display'
    };
    snapshot.logs.records = [
      { ...original, logRecordUid: 'healthy', severityNumber: 9, severityText: 'INFO', timeUnixNano: '1500000001' },
      { ...original, logRecordUid: 'later', timeUnixNano: '1501000001' },
      focused
    ];
    snapshot.collection = {
      ...snapshot.collection,
      atAlert: { ...snapshot.collection.event!, observedAt: 1499, outcome: 'FAILURE' },
      event: { ...snapshot.collection.event!, observedAt: 1800, outcome: 'SUCCESS' }
    };
    snapshot.logs.truncated = true;
    snapshot.traces.truncated = true;
    const onOpenTrace = vi.fn();
    const onOpenLog = vi.fn();
    render(
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenLog={onOpenLog}
        onOpenTrace={onOpenTrace}
      />
    );
    const focus = screen.getByRole('region', { name: 'alertInvestigation.focus.title' });
    expect(screen.getByText('alertInvestigation.sampledLogs')).toBeVisible();

    expect(focus).toHaveTextContent('example.QuoteFailure');
    expect(focus).toHaveTextContent('HTTP 500');
    expect(focus).toHaveTextContent('2.8.0');
    expect(focus).not.toHaveTextContent('do-not-display');
    expect(focus).toHaveTextContent('alertInvestigation.focus.failure');
    expect(focus).toHaveTextContent('alertInvestigation.focus.success');
    fireEvent.click(within(focus).getByRole('button', { name: 'alertInvestigation.focus.log' }));
    fireEvent.click(within(focus).getByRole('button', { name: 'alertInvestigation.focus.trace' }));
    expect(onOpenLog).toHaveBeenCalledWith(focused);
    expect(onOpenTrace).toHaveBeenCalledWith(snapshot.traces.traces[0]);
    expect(focus.textContent.indexOf('alertInvestigation.focus.failure')).toBeLessThan(
      focus.textContent.indexOf('example.QuoteFailure')
    );
    fireEvent.click(screen.getByRole('tab', { name: /sections.traces/u }));
    expect(screen.getByText('alertInvestigation.sampledTraces')).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: /sections.collection/u }));
    const results = screen.getByRole('region', { name: 'alertInvestigation.sections.collection' });
    expect(results).toHaveTextContent('UNREACHABLE');
    expect(results).toHaveTextContent('SUCCESS');
  });

  it('does not link a different trace or echo a sensitive identifier in the alert highlight', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.logs.records[0] = {
      ...snapshot.logs.records[0]!,
      traceId: '9'.repeat(32),
      attributes: { 'exception.type': 'authorization.token' },
      resourceAttributes: { 'service.version': 'secret=value' }
    };
    render(
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenLog={vi.fn()}
        onOpenTrace={vi.fn()}
      />
    );
    const focus = screen.getByRole('region', { name: 'alertInvestigation.focus.title' });
    expect(focus).not.toHaveTextContent(/authorization|secret/);
    expect(within(focus).queryByRole('button', { name: 'alertInvestigation.focus.trace' })).toBeNull();
    expect(within(focus).getByRole('button', { name: 'alertInvestigation.focus.log' })).toBeVisible();
  });

  it('keeps unknown collection facts neutral while the collection block remains ready', () => {
    const snapshot = alertInvestigationSnapshot();
    render(
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenLog={vi.fn()}
        onOpenTrace={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: /sections.collection/u }));
    const region = screen.getByRole('region', { name: 'alertInvestigation.sections.collection' });
    expect(within(region).getAllByText('alertInvestigation.collection.notRecorded').length).toBeGreaterThan(0);
    expect(region).not.toHaveTextContent('-1');
    expect(region.querySelector('[data-state="unavailable"]')).not.toBeInTheDocument();
  });

  it('uses exact trace evidence for the trace handoff and never starts a runtime for unavailable evidence', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.metrics = { ...snapshot.metrics, state: 'unavailable', reason: 'query_strategy_unavailable', series: [] };
    snapshot.logs = { ...snapshot.logs, state: 'empty', reason: 'no_data', records: [] };
    const onOpenTrace = vi.fn();
    render(
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenLog={vi.fn()}
        onOpenTrace={onOpenTrace}
      />
    );

    expect(runtime.metrics).not.toHaveBeenCalled();
    expect(runtime.logs).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: /sections.traces/u })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /sections.metrics/u })).toHaveTextContent(
      'alertInvestigation.states.unavailable'
    );
    expect(screen.getByRole('tab', { name: /sections.logs/u })).toHaveTextContent('0');
    fireEvent.click(screen.getByRole('button', { name: 'alertInvestigation.actions.openTrace' }));
    expect(onOpenTrace).toHaveBeenCalledWith(snapshot.traces.traces[0]);
    fireEvent.click(screen.getByRole('tab', { name: /sections.metrics/u }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('alertInvestigation.states.noMetricQuery');
    expect(runtime.metrics).not.toHaveBeenCalled();
  });

  it('explains a missing topology identity without calling an empty graph or a storage failure an identity error', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.topology = { ...snapshot.topology, state: 'unavailable', reason: 'identity_unavailable', edges: [] };
    if (snapshot.identity.identity) snapshot.identity.identity.entityType = null;
    const view = () => (
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenLog={vi.fn()}
        onOpenTrace={vi.fn()}
        onOpenTopology={vi.fn()}
      />
    );
    const { rerender } = render(view());
    fireEvent.click(screen.getByRole('tab', { name: /sections.topology/u }));
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('alertInvestigation.states.noTopologyIdentity');
    expect(within(panel).queryByRole('button')).toBeNull();
    snapshot.topology.reason = 'storage_unavailable';
    rerender(view());
    expect(panel).toHaveTextContent('alertInvestigation.states.unavailable');
    snapshot.topology = { ...snapshot.topology, state: 'empty', reason: 'no_data' };
    rerender(view());
    expect(panel).toHaveTextContent('alertInvestigation.states.empty');
  });

  it('opens the selected record from any Perses row in trigger order, including rows beyond the first five', () => {
    const onOpenLog = vi.fn();
    const snapshot = alertInvestigationSnapshot();
    snapshot.logs.records = Array.from({ length: 7 }, (_, index) => ({
      ...snapshot.logs.records[0]!,
      logRecordUid: `log-${index + 1}`
    }));
    render(
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenLog={onOpenLog}
        onOpenTrace={vi.fn()}
      />
    );

    const { logRowSelection } = runtime.logs.mock.calls[0]![0];
    expect(logRowSelection.getAriaLabel(6)).toContain('log-7');
    logRowSelection.onSelect(6);
    logRowSelection.onSelect(17);
    expect(onOpenLog).toHaveBeenCalledOnce();
    expect(onOpenLog).toHaveBeenCalledWith(snapshot.logs.records[6]);
  });

  it('does not present failure diagnostics for a successful collection event', () => {
    const snapshot = alertInvestigationSnapshot();
    snapshot.collection.event = { ...snapshot.collection.event!, outcome: 'SUCCESS' };
    render(
      <AlertInvestigationView
        state={{
          kind: 'ready',
          route: alertReadyRoute(),
          snapshot,
          perses: createAlertInvestigationPersesResults(snapshot)
        }}
        onBack={vi.fn()}
        onOpenLog={vi.fn()}
        onOpenTrace={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: /sections.collection/u }));
    const region = screen.getByRole('region', { name: 'alertInvestigation.sections.collection' });
    expect(region).not.toHaveTextContent('alertInvestigation.collection.failureClass');
    expect(region).not.toHaveTextContent('alertInvestigation.collection.phase');
  });
});
