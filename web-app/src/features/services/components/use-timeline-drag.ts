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

import { useEffect, useState, type PointerEvent } from 'react';
import type { ExactTimeWindow } from '@/shared/query-context';

type Drag = { id: number; left: number; width: number; origin: number; current: number };
type PlotEvent = PointerEvent<HTMLDivElement>;

function selectedRange(drag: Drag | undefined, start: number, end: number, anchor: number | undefined) {
  if (!drag || anchor == null || Math.abs(drag.current - drag.origin) < 6) return;
  const at = (x: number) => start + Math.round((end - start) * Math.max(0, Math.min(1, (x - drag.left) / drag.width)));
  // Alert evidence uses a half-open interval. Always include the trigger in the visible selection.
  const from = Math.min(at(drag.origin), at(drag.current), anchor);
  const to = Math.max(at(drag.origin), at(drag.current), anchor + 1);
  if (from >= start && to <= end && (from > start || to < end)) return { from, to };
}

export function useTimelineDrag(
  start: number,
  end: number,
  anchor: number | undefined,
  commit: ((range: ExactTimeWindow) => void) | undefined
) {
  const [drag, setDrag] = useState<Drag>();
  const pointer = drag?.id;
  useEffect(() => {
    if (pointer == null) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrag(undefined);
    };
    document.addEventListener('keydown', cancel);
    return () => document.removeEventListener('keydown', cancel);
  }, [pointer]);

  const startDrag = (event: PlotEvent) => {
    if (
      event.button !== 0 ||
      event.pointerType === 'touch' ||
      (event.target instanceof Element && event.target.closest('button'))
    )
      return;
    const { width, left } = event.currentTarget.getBoundingClientRect();
    if (!width) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag({ id: event.pointerId, left, width, origin: event.clientX, current: event.clientX });
  };
  const endDrag = (event: PlotEvent) => {
    if (!drag || drag.id !== event.pointerId) return;
    const range = selectedRange({ ...drag, current: event.clientX }, start, end, anchor);
    setDrag(undefined);
    if (range) commit?.(range);
  };
  const move = (event: PlotEvent) => {
    if (drag && drag.id === event.pointerId) setDrag({ ...drag, current: event.clientX });
  };
  const stop = () => setDrag(undefined);
  return {
    selection: selectedRange(drag, start, end, anchor),
    events:
      commit && anchor != null
        ? {
            onPointerDown: startDrag,
            onPointerMove: move,
            onPointerUp: endDrag,
            onPointerCancel: stop,
            onLostPointerCapture: stop
          }
        : undefined
  };
}
