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

import type { ComponentType } from 'react';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { IssueSourceResolver } from './delivery-links';
import type { buildServiceLogPatternQuery } from './services-navigation';

export type ChangeMonitorSlot = {
  MonitorEvidence?:
    | ComponentType<{
        id: string;
        name: string;
        entityId: string;
        start: number;
        end: number;
        anchor?: number | undefined;
        timeZone: string;
      }>
    | undefined;
};

export type ChangeLogSlot = {
  LogIssues?:
    | ComponentType<{
        query: ReturnType<typeof buildServiceLogPatternQuery>;
        window: ExactTimeWindow;
        revision: number;
        release?: string | undefined;
        sourceFor?: IssueSourceResolver | undefined;
        inspectCommit?: boolean | undefined;
        onDismiss?: (() => void) | undefined;
      }>
    | undefined;
};

export type ChangeSlots = ChangeMonitorSlot &
  ChangeLogSlot & {
    CompareVersions?:
      | ComponentType<{
          serviceName: string;
          serviceNamespace?: string | undefined;
          environment?: string | undefined;
          start: number;
          end: number;
          timeZone: string;
          versions: string[];
          selectedVersion?: string | undefined;
          baselineVersion?: string | undefined;
          revisionFor?:
            ((version: string) => { repository: string; commit: string; sha: string } | undefined) | undefined;
          diff?: (baseline: string, comparison: string) => string | undefined;
          returnPath: string;
        }>
      | undefined;
  };
