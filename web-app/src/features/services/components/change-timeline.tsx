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
import { Segmented, Tooltip } from 'antd';
import { RollbackOutlined, CloseCircleOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import type { ChangePoint, Release } from '../model/service-changes';
import styles from './change-timeline.module.css';

const measures = ['errorRate', 'requests', 'latencyP95'] as const;
type Measure = (typeof measures)[number];
type Props = {
  start: number;
  end: number;
  anchor: number | undefined;
  timeZone: string;
  rows: Release[];
  selected: Release | undefined;
  select: (key: string) => void;
  trend: ChangePoint[];
};

function valueOf(row: ChangePoint, metric: Measure) {
  if (metric === 'latencyP95') return row.latencyP95Ms;
  if (metric === 'requests') return row.requests;
  return row.requests ? row.errors / row.requests : null;
}

function timelineContainer(trigger: HTMLElement) {
  return trigger.closest('section') ?? trigger;
}

function measurement(metric: Measure, locale: string) {
  const formatter = new Intl.NumberFormat(locale, {
    style: metric === 'errorRate' ? 'percent' : 'decimal',
    maximumFractionDigits: 2
  });
  return (value: number) => formatter.format(value) + (metric === 'latencyP95' ? ' ms' : '');
}

export function ChangeTimeline(props: Props) {
  const { t } = useTranslation();
  const [measure, setMeasure] = useState<Measure>('errorRate');
  return (
    <section className={styles.timeline} aria-label={t('services.changes.timeline')}>
      <div className={styles.tools}>
        <div className={styles.title}>
          <h3>{t('services.changes.timeline')}</h3>
          {props.selected && !props.selected.previous && (
            <span className={styles.current}>
              <strong>{props.selected.version || t('services.changes.noVersion')}</strong>
              <time>{formatShortLocalTime(props.selected.time, { timeZone: props.timeZone })}</time>
            </span>
          )}
        </div>
        <Segmented<Measure>
          aria-label={t('services.changes.timeline')}
          value={measure}
          onChange={setMeasure}
          options={measures.map(value => ({ value, label: t('services.' + value) }))}
        />
      </div>
      <TimelinePlot {...props} measure={measure} />
    </section>
  );
}

function TimelinePlot(props: Props & { measure: Measure }) {
  const { start, end, trend, measure, timeZone } = props;
  const { t, i18n } = useTranslation();
  const calendar = new Intl.DateTimeFormat(i18n.language, { timeZone });
  const crossesDate = calendar.format(start) !== calendar.format(end);
  const stamp = new Intl.DateTimeFormat(i18n.language, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(crossesDate ? { month: '2-digit', day: '2-digit' } : {}),
    ...(end - start < 300_000 ? { second: '2-digit' } : {})
  });
  const position = (time: number) => (100 * (time - start)) / (end - start);
  const samples = trend.flatMap(row => {
    const value = valueOf(row, measure);
    return value == null ? [] : [{ time: row.time, value }];
  });
  const peak = Math.max(0, ...samples.map(sample => sample.value));
  const label = measurement(measure, i18n.language);
  return (
    <div className={styles.canvas}>
      <div className={styles.scale}>
        {peak > 0 && <span>{label(peak)}</span>}
        <span>{samples.length > 0 ? label(0) : null}</span>
      </div>
      <div className={styles.plot}>
        {Array.from({ length: 3 }, (_, index) => (
          <div className={styles.grid} key={index} />
        ))}
        {samples.length === 0 && <span className={styles.empty}>{t('services.changes.noSamples')}</span>}
        {samples.map(({ time, value }) => (
          <Tooltip key={time} getPopupContainer={timelineContainer} title={stamp.format(time) + ' · ' + label(value)}>
            <span
              role="img"
              aria-label={stamp.format(time) + ' · ' + label(value)}
              className={styles.bar}
              style={{
                left: 'min(' + position(time) + '%, 100% - min(3.55%, 40px))',
                height: (peak ? (value / peak) * 100 : 0) + '%'
              }}
            />
          </Tooltip>
        ))}
        <Markers {...props} position={position} />
        <div className={styles.axis}>
          {[0, 1, 2, 3, 4].map(index => (
            <span key={index}>{stamp.format(start + ((end - start) * index) / 4)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function Markers({
  anchor,
  timeZone,
  rows,
  position,
  select,
  selected
}: Props & { position: (time: number) => number }) {
  const { t } = useTranslation();
  const label = (row: Release) =>
    [
      row.version || 'CDEvents',
      formatShortLocalTime(row.time, { timeZone, date: true }),
      row.event?.rollback && t('services.changes.rollback'),
      t('services.changes.' + row.status)
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <>
      {rows
        .filter(row => !row.previous)
        .map(row => (
          <div
            key={row.key}
            className={styles.marker}
            data-active={selected?.key === row.key}
            data-status={row.status}
            style={{ left: position(row.time) + '%' }}
          >
            <Tooltip getPopupContainer={timelineContainer} title={label(row)}>
              <button
                type="button"
                aria-pressed={selected?.key === row.key}
                aria-label={label(row)}
                onClick={() => select(row.key)}
              >
                {row.status === 'FAILED' ? (
                  <CloseCircleOutlined aria-hidden />
                ) : (
                  row.event?.rollback && <RollbackOutlined aria-hidden />
                )}
              </button>
            </Tooltip>
          </div>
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
