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

import { useState } from 'react';
import type { ExactTimeWindow, InvestigationTimeWindow } from '@/shared/query-context';
import type { Measure } from '../model/change-timeline';

type Scope = { alertId: number; window: InvestigationTimeWindow };
type Selection = {
  alertId: number;
  timeZone: string;
  original: ExactTimeWindow;
  range: ExactTimeWindow;
  measure: Measure;
};

export type TimelineZoom = {
  onZoom: (range: ExactTimeWindow, measure: Measure) => void;
  onReset: (() => void) | undefined;
  measure: Measure | undefined;
};

export function useAlertTimelineZoom(
  scope: Scope | undefined,
  commit: ((range: ExactTimeWindow) => void) | undefined
): TimelineZoom | undefined {
  const [selection, setSelection] = useState<Selection>();
  if (!scope || !commit) return;
  const { alertId, window } = scope;
  const { from, to, timeZone } = window;
  const active =
    selection?.alertId === alertId &&
    selection.timeZone === timeZone &&
    selection.range.from === from &&
    selection.range.to === to
      ? selection
      : undefined;
  return {
    measure: selection?.alertId === alertId ? selection.measure : undefined,
    onReset: active && (() => commit(active.original)),
    onZoom: (range, measure) => {
      setSelection({ alertId, timeZone, original: active?.original ?? { from, to }, range, measure });
      commit(range);
    }
  };
}
