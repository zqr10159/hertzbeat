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

import { Tooltip } from 'antd';
import { RollbackOutlined, CloseCircleOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import type { Release } from '../model/service-changes';
import styles from './change-timeline-markers.module.css';

export type ChangeMarkerProps = {
  anchor: number | undefined;
  timeZone: string;
  rows: Release[];
  selected: Release | undefined;
  select: (key: string, trigger: HTMLButtonElement) => void;
};

type Props = ChangeMarkerProps & {
  position: (time: number) => number;
  width: number;
  inDialog: boolean;
  container: (trigger: HTMLElement) => HTMLElement;
};

type Marker = { row: Release; raised: boolean; group?: Release[] };

// Two nearby releases can be targeted separately. Denser sets open the alert's change list.
function visibleMarkers({ rows, position, width, inDialog, selected }: Props) {
  const groups: Release[][] = [];
  for (const row of rows) {
    if (row.previous) continue;
    const last = groups.at(-1);
    const recent = last?.[0];
    if (
      last &&
      recent &&
      (row.time === recent.time ||
        (width > 0 && (Math.abs(position(row.time) - position(recent.time)) * width) / 100 < 28))
    ) {
      last.push(row);
    } else groups.push([row]);
  }
  return groups.flatMap((group): Marker[] => {
    if (inDialog && group.length > 2) {
      return [{ row: group.find(item => item.key === selected?.key) ?? group[0]!, group, raised: false }];
    }
    return group.map((row, index) => ({ row, raised: index % 2 !== 0 }));
  });
}

export function ChangeTimelineMarkers(props: Props) {
  const { anchor, timeZone, position } = props;
  const { t } = useTranslation();
  return (
    <>
      {visibleMarkers(props).map(marker => (
        <ReleaseMarker key={marker.group?.[0]?.key ?? marker.row.key} {...props} {...marker} />
      ))}
      {anchor !== undefined && (
        <div className={styles.anchor} style={{ left: position(anchor) + '%' }}>
          <span data-left={position(anchor) > 50}>
            {t('services.changes.alert')} · {formatShortLocalTime(anchor, { timeZone })}
          </span>
        </div>
      )}
    </>
  );
}

function useMarkerLabel(row: Release, group: Release[] | undefined, timeZone: string) {
  const { t } = useTranslation();
  const stamp = (item: Release) => formatShortLocalTime(item.time, { timeZone, date: true });
  return group
    ? [
        t('services.changes.count', { total: group.length }),
        ...new Set([stamp(group[group.length - 1]!), stamp(group[0]!)])
      ].join(' · ')
    : [
        row.version || 'CDEvents',
        stamp(row),
        row.event?.rollback && t('services.changes.rollback'),
        t('services.changes.' + row.status)
      ]
        .filter(Boolean)
        .join(' · ');
}

function ReleaseMarker({
  row,
  group,
  raised,
  position,
  timeZone,
  selected,
  select,
  inDialog,
  container
}: Props & Marker) {
  const label = useMarkerLabel(row, group, timeZone);
  const active = selected?.key === row.key;
  const key = group && !active ? '' : row.key;
  return (
    <div
      className={styles.marker}
      data-active={active}
      data-status={group ? undefined : row.status}
      data-raised={raised}
      style={{ left: position(group?.[0]?.time ?? row.time) + '%' }}
    >
      <Tooltip getPopupContainer={container} title={label} trigger={['hover', 'focus']}>
        <button
          type="button"
          aria-pressed={active}
          aria-haspopup={inDialog ? 'dialog' : undefined}
          aria-label={label}
          onClick={event => select(key, event.currentTarget)}
        >
          <MarkerIcon {...{ row, group }} />
        </button>
      </Tooltip>
    </div>
  );
}

function MarkerIcon({ row, group }: { row: Release; group: Release[] | undefined }) {
  if (group) return <b>{group.length}</b>;
  if (row.status === 'FAILED') return <CloseCircleOutlined aria-hidden />;
  return row.event?.rollback ? <RollbackOutlined aria-hidden /> : null;
}
