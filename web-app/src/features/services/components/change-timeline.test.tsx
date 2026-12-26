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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { ChangeTimeline } from './change-timeline';
import type { Release } from '../model/service-changes';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
afterEach(cleanup);
const rows: Release[] = [
  { time: 9000, key: '3', version: '2.0', status: 'SUCCESS', previous: false },
  { time: 1000, key: '1', version: '1.0', status: 'SUCCESS', previous: true }
];

it('allows navigating a release without drawing a baseline outside the window or fake latency samples', () => {
  const select = vi.fn();
  render(
    <ChangeTimeline
      start={2000}
      end={14000}
      anchor={10000}
      timeZone="UTC"
      rows={rows}
      select={select}
      selected={rows[0]}
      trend={[{ time: 2500, requests: 10, errors: 1, latencyP95Ms: null }]}
    />
  );
  expect(screen.getByText('2.0')).toBeVisible();
  expect(screen.getByText('2.0').parentElement).toHaveTextContent('00:00:09');
  fireEvent.click(screen.getByRole('button', { name: /2\.0/ }));
  expect(select).toHaveBeenCalledWith('3');
  expect(screen.queryByRole('button', { name: /1\.0/ })).toBeNull();
  fireEvent.click(screen.getByText('services.latencyP95'));
  expect(screen.getByText('services.changes.noSamples')).toBeVisible();
});

it('distinguishes rollbacks from a normal release and labels dates across midnight', () => {
  const event = {
    serviceName: 'checkout',
    eventId: 'r1',
    version: '2.0',
    source: 'ci',
    status: 'SUCCESS',
    time: 86395000,
    rollback: true
  } as const;
  const rollback: Release = { ...event, event, key: 'rollback', previous: false };
  render(
    <ChangeTimeline
      start={86390000}
      end={86401000}
      anchor={undefined}
      timeZone="UTC"
      rows={[rollback]}
      select={vi.fn()}
      selected={rollback}
      trend={[]}
    />
  );
  expect(screen.getByRole('button', { name: /services.changes.rollback/ })).toBeVisible();
  expect(screen.getByText(/01.02/)).toBeVisible();
});
