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

import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { ServiceInsight } from '../model/service-insights';
import type { Release } from '../model/service-changes';
import { ChangeImpact } from './change-impact';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
afterEach(cleanup);
const query = {
  serviceName: 'checkout',
  serviceNamespace: 'shop',
  environment: 'prod',
  start: 10000,
  end: 80000,
  timeZone: 'UTC',
  observed: true,
  section: 'changes'
} as const;
const selected: Release = { time: 15000, status: 'SUCCESS', key: '23', version: '2', previous: false };
const sample: ServiceInsight = {
  kind: 'ERROR_RATE',
  dimension: 'service.version',
  value: '2',
  cohort: { requests: 50, errors: 10, meanLatencyMs: 140 },
  comparison: { requests: 100, errors: 1, meanLatencyMs: 80 },
  traceId: 'a'.repeat(32),
  spanId: 'b'.repeat(16),
  seenAt: 22000
};

it('shows both cohort comparisons with direct samples in the original investigation window', () => {
  render(
    <MemoryRouter>
      <ChangeImpact query={query} selected={selected} findings={[{ ...sample, kind: 'LATENCY' }, sample]} />
    </MemoryRouter>
  );
  expect(screen.getByText('20%')).toBeVisible();
  expect(screen.getByText('1%')).toBeVisible();
  expect(screen.getByText(/140\s*ms/)).toBeVisible();
  expect(screen.getByText(/80\s*ms/)).toBeVisible();
  const links = screen.getAllByRole('link');
  expect(links).toHaveLength(2);
  const href = new URL(links[0]!.getAttribute('href')!, 'https://hertzbeat.local');
  expect(href.searchParams.get('traceId')).toBe(sample.traceId);
  expect(href.searchParams.get('servicesReturnTo')).toContain('section=changes');
  expect(href.searchParams.get('servicesReturnTo')).toContain('start=10000');
});
it('does not attribute old, other-version or unrelated findings to this deploy', () => {
  const { container, rerender } = render(
    <ChangeImpact
      query={query}
      selected={selected}
      findings={[
        { ...sample, seenAt: 11000 },
        { ...sample, value: '1' },
        { ...sample, dimension: 'service.instance.id' }
      ]}
    />
  );
  expect(container).toBeEmptyDOMElement();
  rerender(<ChangeImpact query={query} selected={{ ...selected, status: 'FAILED' }} findings={[sample]} />);
  expect(container).toBeEmptyDOMElement();
});

it('can pivot from a rollback to the release serving the failed request without reassigning the error', () => {
  const rollback = { ...selected, time: 30000, version: '1', key: '24' };
  const select = vi.fn();
  const { rerender } = render(
    <MemoryRouter>
      <ChangeImpact
        query={{ ...query, anchor: 32000 }}
        selected={rollback}
        findings={[sample]}
        rows={[rollback, selected]}
        select={select}
      />
    </MemoryRouter>
  );
  expect(screen.queryByText('services.changes.versionWindow')).toBeNull();
  expect(screen.getByText('services.changes.windowFailure')).toBeVisible();
  screen.getByRole('button', { name: 'services.changes.investigateVersion' }).click();
  expect(select).toHaveBeenCalledWith(selected.key);
  rerender(
    <MemoryRouter>
      <ChangeImpact
        query={{ ...query, anchor: 32000 }}
        selected={rollback}
        findings={[sample]}
        rows={[rollback, selected, { ...selected, key: 'conflict' }]}
        select={select}
      />
    </MemoryRouter>
  );
  expect(screen.getByRole('link')).toHaveAttribute('href', expect.stringContaining(sample.traceId));
  expect(screen.queryByRole('button')).toBeNull();
});

it('leads with the failing request and tells it apart from the latency sample', () => {
  const latency = { ...sample, kind: 'LATENCY' as const, traceId: 'f'.repeat(32) };
  render(
    <MemoryRouter>
      <ChangeImpact query={query} selected={selected} findings={[latency, sample]} />
    </MemoryRouter>
  );
  expect(screen.getByText('10 / 50')).toBeVisible();
  const [first, second] = screen.getAllByRole('link');
  expect(first).toHaveAccessibleName('serviceMap.context.openFailedTrace');
  expect(first?.getAttribute('href')).toContain(sample.traceId);
  expect(second).toHaveAccessibleName('services.changes.latencySample');
  expect(second?.getAttribute('href')).toContain(latency.traceId);
});
