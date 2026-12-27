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

import { memo, useMemo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DownOutlined, RightOutlined, ZoomOutOutlined } from '@ant-design/icons';
import { Button, Segmented, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import { ChangeTimelineMarkers, type ChangeMarkerProps } from './change-timeline-markers';
import { measures, timelineSeries, type Measure } from '../model/change-timeline';
import type { TimelineZoom } from '../controller/use-alert-timeline-zoom';
import { useTimelineDrag } from './use-timeline-drag';
import type { ChangePoint } from '../model/service-changes';
import styles from './change-timeline.module.css';

type Props = ChangeMarkerProps & {
  start: number;
  end: number;
  trend: ChangePoint[];
  actions?: ReactNode;
  zoom?: TimelineZoom | undefined;
};

export function ChangeTimeline(props: Props) {
  const { t } = useTranslation();
  const [measure, setMeasure] = useState<Measure>(props.zoom?.measure ?? 'errorRate');
  const [expanded, setExpanded] = useState(true);
  const title = t('services.changes.timeline');
  return (
    <section className={styles.timeline} aria-label={t('services.changes.timeline')}>
      <div className={styles.tools}>
        <div className={styles.title}>
          <h3>
            {props.actions ? (
              <button
                className={styles.toggle}
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <DownOutlined aria-hidden /> : <RightOutlined aria-hidden />}
                {title}
              </button>
            ) : (
              title
            )}
          </h3>
          {props.actions ?? <CurrentRelease {...props} />}
        </div>
        {expanded && (
          <div className={styles.controls}>
            {props.zoom?.onReset && (
              <Button
                type="text"
                size="small"
                title={t('services.changes.resetRange')}
                aria-label={t('services.changes.resetRange')}
                icon={<ZoomOutOutlined aria-hidden />}
                onClick={props.zoom.onReset}
              />
            )}
            <Segmented<Measure>
              aria-label={title}
              value={measure}
              onChange={setMeasure}
              options={measures.map(value => ({ value, label: t('services.' + value) }))}
            />
          </div>
        )}
      </div>
      {expanded && <TimelinePlot {...props} measure={measure} />}
    </section>
  );
}

function timelineContainer(trigger: HTMLElement) {
  return trigger.closest('section') ?? trigger;
}

function CurrentRelease({ selected, timeZone }: Props) {
  const { t } = useTranslation();
  if (!selected || selected.previous) return null;
  return (
    <span className={styles.current}>
      <strong>{selected.version || t('services.changes.noVersion')}</strong>
      <time>{formatShortLocalTime(selected.time, { timeZone })}</time>
    </span>
  );
}

function TimelinePlot(props: Props & { measure: Measure }) {
  const { start, end, measure, timeZone, zoom, trend } = props;
  const { plot, width } = usePlotSize();
  const { t, i18n } = useTranslation();
  const { selection, events } = useTimelineDrag(
    start,
    end,
    props.anchor,
    zoom && (range => zoom.onZoom(range, measure))
  );
  const series = useMemo(
    () => timelineSeries({ start, end, measure, timeZone, trend }, i18n.language),
    [start, end, measure, timeZone, trend, i18n.language]
  );
  const { position, samples, peak, stamp, label } = series;
  return (
    <div className={styles.canvas}>
      <div className={styles.scale}>
        {peak > 0 && <span>{label(peak)}</span>}
        <span>{samples.length > 0 ? label(0) : null}</span>
      </div>
      <div
        className={styles.plot}
        ref={plot}
        {...events}
        role={events ? 'group' : undefined}
        aria-label={events ? t('services.changes.dragZoom') : undefined}
      >
        {Array.from({ length: 3 }, (_, index) => (
          <div className={styles.grid} key={index} />
        ))}
        {samples.length === 0 && <span className={styles.empty}>{t('services.changes.noSamples')}</span>}
        <TimelineBars {...series} />
        {selection && (
          <div
            className={styles.selection}
            style={{ left: position(selection.from) + '%', right: 100 - position(selection.to) + '%' }}
            aria-hidden
          />
        )}
        <ChangeTimelineMarkers
          {...props}
          container={timelineContainer}
          inDialog={!!props.actions}
          position={position}
          width={width}
        />
        <div className={styles.axis}>
          {selection ? (
            <strong>
              {formatShortLocalTime(selection.from, { timeZone })} – {formatShortLocalTime(selection.to, { timeZone })}
            </strong>
          ) : (
            [0, 1, 2, 3, 4].map(index => <span key={index}>{stamp.format(start + ((end - start) * index) / 4)}</span>)
          )}
        </div>
      </div>
    </div>
  );
}

const TimelineBars = memo(function TimelineBars({
  position,
  samples,
  peak,
  stamp,
  label
}: ReturnType<typeof timelineSeries>) {
  return (
    <>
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
    </>
  );
});

function usePlotSize() {
  const plot = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(0);
  useLayoutEffect(() => {
    const node = plot.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    resize(node.clientWidth);
    const observer = new ResizeObserver(() => resize(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { plot, width };
}
