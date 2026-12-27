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
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { useServiceSections } from './use-service-changes';
import type { DeliverySettings } from '../model/delivery-settings';
import { releases, selectRelease, type ChangeContext, type Release } from '../model/service-changes';
import { compareReleases } from '../model/release-investigation';

export function useReleaseInspection(
  data: ChangeContext,
  query: ServicesQuery,
  settings: DeliverySettings | undefined
) {
  const rows = releases(data);
  const selected = selectRelease(rows, query.anchor ?? data.end, query.deploymentEvent, data.truncated);
  const atAlert = query.anchor === undefined ? undefined : selectRelease(rows, query.anchor, undefined, data.truncated);
  const expand = useEarlierRelease(query, selected);
  const compared = compareReleases(data, rows, selected, settings, expand);
  const version = releaseVersion(selected);
  const diffUrl = compared.baselineVersion && version ? compared.diff(compared.baselineVersion, version) : undefined;
  const selectedKey = selected?.key;
  const target = query.inspect === 'commit' && selectedKey === query.deploymentEvent;
  const shortcut = useIssueShortcut(data, selectedKey, version, target);
  return {
    rows,
    selected,
    version,
    compared,
    diffUrl,
    atAlert: selected === atAlert,
    restoreKey: atAlert && atAlert.key !== selectedKey ? atAlert.key : undefined,
    fromLink: shortcut.inspectCommit && target,
    ...shortcut
  };
}

function releaseVersion(selected: Release | undefined) {
  return selected?.status === 'SUCCESS' ? (selected.version ?? undefined) : undefined;
}

function useEarlierRelease(query: ServicesQuery, selected: Release | undefined) {
  const open = useServiceSections();
  if (!selected?.previous) return;
  const expanded: ServicesQuery = { ...query, start: selected.time, deploymentEvent: selected.key, inspect: 'commit' };
  if (servicesExactWindow(expanded)) return () => open(expanded);
}

function useIssueShortcut(data: ChangeContext, key: string | undefined, version: string | undefined, target: boolean) {
  // Closing the detail consumes the deep link. Keep the current issue list and its focus until the release changes.
  const [inspection, setInspection] = useState({ key, open: target, sequence: 0 });
  if (inspection.key !== key || (target && !inspection.open))
    setInspection({ key, open: target, sequence: inspection.sequence + 1 });
  const hasLogs =
    !!version &&
    version.length <= 256 &&
    data.versions.some(item => item.version === version && item.signals.includes('logs'));
  return {
    inspectCommit: hasLogs && inspection.open && inspection.key === key,
    inspectionId: inspection.sequence,
    inspect: hasLogs ? () => setInspection({ key, open: true, sequence: inspection.sequence + 1 }) : undefined
  };
}
