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

import { useRef, useState } from 'react';
import { Button, Drawer } from 'antd';
import { RightOutlined } from '@ant-design/icons';
import { Link, type LinkProps } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import type { TimelineZoom } from '../controller/use-alert-timeline-zoom';
import type { ExactTimeWindow } from '@/shared/query-context';
import { formatShortLocalTime, formatZonedTimeRange } from '@/shared/time';
import { compareReleases } from '../model/release-investigation';
import { changeKey, type ChangeContext, type Release } from '../model/service-changes';
import type { DeliverySettings } from '../model/delivery-settings';
import { ChangeTimeline } from './change-timeline';
import { ChangeHistory } from './change-history';
import { ChangeSummary } from './change-summary';
import styles from './alert-change-timeline.module.css';

type Props = {
  zoom?: TimelineZoom | undefined;
  data: ChangeContext;
  query: ServicesQuery;
  rows: Release[];
  selected: Release | undefined;
  settings: DeliverySettings | undefined;
  loadingSettings: boolean;
  onWindowChange: ((window: ExactTimeWindow) => void) | undefined;
  target: (row: Release, range?: Pick<ServicesQuery, 'start' | 'end' | 'anchor'>) => Pick<LinkProps, 'to' | 'state'>;
};

export function AlertChangeTimeline(props: Props) {
  const { t } = useTranslation();
  const { data, query, rows, selected } = props;
  const { start, end, trend, truncated } = data;
  const [key, select] = useState<string>();
  const trigger = useRef<HTMLElement | null>(null);
  const open = (id: string, button: HTMLElement) => {
    trigger.current = button;
    select(id);
  };
  const total = rows.filter(item => !item.previous).length;
  const actions =
    total || truncated ? (
      <Button
        className={styles.count ?? ''}
        type="link"
        size="small"
        onClick={event => open(selected?.key ?? '', event.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={key !== undefined}
      >
        {t(changeKey('count'), { total: String(total) + (truncated ? '+' : '') })}
        <RightOutlined aria-hidden />
      </Button>
    ) : (
      <span className={styles.note}>{t(changeKey('noChanges'))}</span>
    );
  const active = rows.find(row => row.key === key);
  return (
    <>
      <ChangeTimeline
        {...{ start, end, rows, trend, actions }}
        select={open}
        zoom={props.zoom}
        timeZone={query.timeZone ?? 'UTC'}
        anchor={query.anchor}
        selected={active ?? selected}
      />
      {selected?.previous && <EarlierRelease {...props} row={selected} />}
      <Drawer
        open={key !== undefined}
        destroyOnHidden
        width="min(632px, 100vw)"
        title={t(changeKey('title'))}
        onClose={() => {
          select(undefined);
          queueMicrotask(() => trigger.current?.focus({ preventScroll: true }));
        }}
      >
        <ChangePanel {...props} selected={active} select={select} />
      </Drawer>
    </>
  );
}

function ChangePanel(props: Props & { select: (key: string) => void }) {
  const { t } = useTranslation();
  const { query, data, rows, selected, settings, loadingSettings, select, target } = props;
  const { timeZone = 'UTC', anchor } = query;
  const { baselineVersion, diff } = compareReleases(data, rows, selected, settings);
  const diffUrl = baselineVersion && selected?.version ? diff(baselineVersion, selected.version) : undefined;
  return (
    <div className={styles.panel}>
      <div className={styles.context}>
        <strong>{[query.serviceName, query.serviceNamespace, query.environment].filter(Boolean).join(' / ')}</strong>
        <span>{formatZonedTimeRange(data.start, data.end, { timeZone, date: true })}</span>
      </div>
      <ChangeHistory {...{ query, rows, selected, settings, select }} truncated={data.truncated} />
      {selected && (
        <>
          <ChangeSummary {...{ data, rows, selected, settings, loadingSettings, timeZone, anchor, diffUrl }} />
          {selected.previous && <EarlierRelease {...props} row={selected} />}
          <Link {...target(selected)}>
            {t(changeKey('openDeployment'))} <RightOutlined aria-hidden />
          </Link>
        </>
      )}
    </div>
  );
}

function EarlierRelease({ row, query, onWindowChange, target }: Props & { row: Release }) {
  const { t } = useTranslation();
  const start = Math.max(1, row.time - 900_000);
  const expanded = servicesExactWindow({ ...query, start }) ?? servicesExactWindow({ ...query, start: row.time });
  return (
    <div className={styles.earlier}>
      <strong>{row.version}</strong>
      <time>{formatShortLocalTime(row.time, { date: true, timeZone: query.timeZone })}</time>
      <span>{t(changeKey('beforeWindow'))}</span>
      {expanded && onWindowChange ? (
        <Button size="small" type="link" onClick={() => onWindowChange(expanded)}>
          {t(changeKey('includeDeployment'))}
        </Button>
      ) : (
        <Link {...target(row, { start, end: row.time + 900_000, anchor: undefined })}>
          {t(changeKey('openPeriod'))}
        </Link>
      )}
    </div>
  );
}
