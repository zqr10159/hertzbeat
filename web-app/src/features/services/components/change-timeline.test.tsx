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
  expect(select).toHaveBeenCalledWith('3', screen.getByRole('button', { name: /2\.0/ }));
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

it('keeps releases with the same timestamp independently selectable', () => {
  const second = { ...rows[0]!, key: '4', version: '2.1' };
  const select = vi.fn();
  render(
    <ChangeTimeline
      start={2000}
      end={14000}
      anchor={10000}
      timeZone="UTC"
      rows={[second, ...rows]}
      select={select}
      selected={second}
      trend={[]}
    />
  );
  const newer = screen.getByRole('button', { name: /^2\.1/ });
  const older = screen.getByRole('button', { name: /^2\.0/ });
  expect(newer.parentElement?.dataset.raised).not.toEqual(older.parentElement?.dataset.raised);
  fireEvent.click(older);
  expect(select).toHaveBeenCalledWith('3', older);
});

it('collapses the alert graph while keeping its change list accessible', () => {
  render(
    <ChangeTimeline
      start={2000}
      end={14000}
      anchor={10000}
      timeZone="UTC"
      rows={rows}
      select={vi.fn()}
      selected={rows[0]}
      actions={<button type="button">Changes (1)</button>}
      trend={[{ time: 5000, requests: 5, errors: 2 }]}
    />
  );
  const toggle = screen.getByRole('button', { name: 'services.changes.timeline', expanded: true });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('img', { name: /40%/u })).toBeNull();
  expect(screen.getByRole('button', { name: 'Changes (1)' })).toBeVisible();
  fireEvent.click(toggle);
  expect(screen.getByRole('img', { name: /40%/u })).toBeVisible();
});

it('zooms the selected plot range with the trigger, and cancels on Escape or an incidental click', () => {
  const onZoom = vi.fn();
  const onReset = vi.fn();
  render(
    <ChangeTimeline
      start={2000}
      end={14000}
      anchor={10000}
      timeZone="UTC"
      rows={rows}
      select={vi.fn()}
      selected={rows[0]}
      zoom={{ onZoom, onReset, measure: 'requests' }}
      trend={[{ time: 5000, requests: 5, errors: 2 }]}
    />
  );
  const plot = screen.getByRole('group', { name: 'services.changes.dragZoom' });
  const down = (x: number) =>
    fireEvent.pointerDown(plot, { clientX: x, pointerType: 'mouse', button: 0, pointerId: 3 });
  const move = (x: number) => fireEvent.pointerMove(plot, { clientX: x, pointerType: 'mouse', pointerId: 3 });
  const up = (x: number) => fireEvent.pointerUp(plot, { clientX: x, pointerType: 'mouse', pointerId: 3 });
  vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 600, 112));
  down(200);
  up(201);
  down(500);
  move(200);
  fireEvent.keyDown(document, { key: 'Escape' });
  up(200);
  expect(onZoom).not.toHaveBeenCalled();
  down(580);
  move(250);
  up(250);
  expect(onZoom).toHaveBeenCalledWith({ from: 5000, to: 11600 }, 'requests');
  down(160);
  up(220);
  expect(onZoom).toHaveBeenLastCalledWith({ from: 3200, to: 10001 }, 'requests');
  fireEvent.click(screen.getByRole('button', { name: 'services.changes.resetRange' }));
  expect(onReset).toHaveBeenCalledOnce();
});
