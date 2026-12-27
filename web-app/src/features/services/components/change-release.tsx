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

import { ExportOutlined } from '@ant-design/icons';
import { Tag } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import { selectionMessage } from '../model/release-investigation';
import { changeKey, type ChangeContext, type Release } from '../model/service-changes';
import styles from './change-summary.module.css';

type Props = {
  data: ChangeContext;
  rows: Release[];
  selected: Release | undefined;
  timeZone: string;
  anchor?: number | undefined;
};

export function Outbound({ url, children }: { url: string | undefined; children: ReactNode }) {
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {children} <ExportOutlined aria-hidden />
    </a>
  ) : (
    <span>{children}</span>
  );
}

export function ReleaseStatus({ row }: { row: Release }) {
  const { t } = useTranslation();
  const color = { SUCCESS: 'success', FAILED: 'error', STARTED: 'processing', CANCELLED: 'default' }[row.status];
  return (
    <Tag color={color}>
      {row.event?.rollback && t(changeKey('rollback')) + ' · '}
      {t(changeKey(row.status))}
    </Tag>
  );
}

export function ReleaseHeading({ data, selected, rows, timeZone, anchor, match }: Props & { match: string }) {
  const { t } = useTranslation();
  if (!selected) {
    const reason = selectionMessage(rows, anchor);
    return <strong>{t(changeKey(reason))}</strong>;
  }
  return (
    <div className={styles.head}>
      <strong>{selected.version || t(changeKey('noVersion'))}</strong>
      <ReleaseStatus row={selected} />
      {match === 'observed' && <Tag>{t(changeKey('observed'))}</Tag>}
      {match === 'unobserved' && data.telemetry === 'ready' && <span>{t(changeKey('unobserved'))}</span>}
      {match === 'ambiguous' && <Tag color="warning">{t(changeKey('ambiguousRevision'))}</Tag>}
      <time>{formatShortLocalTime(selected.time, { date: true, timeZone })}</time>
      {selected.previous && <span>{t(changeKey('previous'))}</span>}
      {anchor && (
        <time>
          <AlertOffset anchor={anchor} time={selected.time} />
        </time>
      )}
    </div>
  );
}

export function AlertOffset({ anchor, time }: { anchor: number; time: number }) {
  const { t, i18n } = useTranslation();
  const elapsed = Math.abs(anchor - time);
  if (!elapsed) return <>{t(changeKey('atAlert'))}</>;
  const [unit, scale] = offsetUnit(elapsed);
  const span = new Intl.NumberFormat(i18n.language, { style: 'unit', unit, maximumFractionDigits: 1 }).format(
    elapsed / scale
  );
  return <>{t(changeKey(time < anchor ? 'beforeAlert' : 'afterAlert'), { span })}</>;
}

function offsetUnit(ms: number): [string, number] {
  if (ms < 1000) return ['millisecond', 1];
  if (ms < 60000) return ['second', 1000];
  if (ms < 3600000) return ['minute', 60000];
  if (ms < 86400000) return ['hour', 3600000];
  return ['day', 86400000];
}
