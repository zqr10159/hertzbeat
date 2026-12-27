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

import { ClockCircleOutlined, DownOutlined } from '@ant-design/icons';
import { Button, Input, Popover } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow, InvestigationTimeWindow } from '@/shared/query-context';
import { formatZonedTimeRange } from '@/shared/time';
import { formatWallTime, parseWallTime } from '@/shared/time/wall-time';
import { alertWindowAt, isAlertWindow } from '../model/alert-investigation-route';
import { formatResolutionDuration } from '../model/alert-investigation-header';
import styles from './alert-investigation-window.module.css';

type Props = {
  window: InvestigationTimeWindow;
  anchor: number;
  firing: boolean;
  onChange?: ((window: ExactTimeWindow) => void) | undefined;
};

export function AlertInvestigationWindow(props: Props) {
  const { t } = useTranslation();
  const {
    window: { from, to, timeZone },
    onChange
  } = props;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const label = t('alertInvestigation.exactWindow');
  const text = formatZonedTimeRange(from, to, { timeZone, date: true });
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <div className={styles.window}>
      <dt>{label}</dt>
      <dd>
        {onChange ? (
          <Popover
            trigger="click"
            placement="bottomRight"
            open={open}
            onOpenChange={setOpen}
            destroyOnHidden
            content={<RangeEditor {...props} close={close} />}
          >
            <Button
              ref={button}
              size="small"
              icon={<ClockCircleOutlined aria-hidden />}
              aria-expanded={open}
              aria-haspopup="dialog"
              aria-label={label + ' ' + text}
            >
              <span>{text}</span>
              <DownOutlined aria-hidden />
            </Button>
          </Popover>
        ) : (
          text
        )}
      </dd>
    </div>
  );
}

function RangeEditor({ window, anchor, firing, onChange, close }: Props & { close: () => void }) {
  const { t } = useTranslation();
  const { from, to, timeZone } = window;
  const [start, setStart] = useState(() => formatWallTime(from, timeZone));
  const [end, setEnd] = useState(() => formatWallTime(to, timeZone));
  const [invalid, setInvalid] = useState(false);
  const dialog = useRef<HTMLFormElement>(null);
  useEffect(() => {
    dialog.current?.focus({ preventScroll: true });
  }, []);
  const apply = (next: ExactTimeWindow | undefined) => {
    if (!next || !isAlertWindow(next, anchor)) return setInvalid(true);
    close();
    if (next.from !== from || next.to !== to) onChange?.(next);
  };
  return (
    <form
      ref={dialog}
      tabIndex={-1}
      className={styles.editor}
      onChange={() => setInvalid(false)}
      role="dialog"
      aria-label={t('alertInvestigation.exactWindow')}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onSubmit={e => {
        e.preventDefault();
        apply({ from: parseWallTime(start, timeZone, from), to: parseWallTime(end, timeZone, to) });
      }}
    >
      <QuickRanges {...{ anchor, window, apply }} />
      <TimeField label={t('alertInvestigation.range.start')} value={start} change={setStart} />
      <TimeField label={t('alertInvestigation.range.end')} value={end} change={setEnd} />
      <div className={styles.row}>
        <span>{timeZone}</span>
        {firing && (
          <Button
            size="small"
            type="link"
            onClick={() => apply({ from: parseWallTime(start, timeZone, from), to: Date.now() })}
          >
            {t('alertInvestigation.range.now')}
          </Button>
        )}
      </div>
      {invalid && <div role="alert">{t('alertInvestigation.range.invalid')}</div>}
      <div className={styles.actions}>
        <Button onClick={close}>{t('common.cancel')}</Button>
        <Button htmlType="submit" type="primary">
          {t('alertInvestigation.range.apply')}
        </Button>
      </div>
    </form>
  );
}

function QuickRanges({
  anchor,
  window: { from, to },
  apply
}: Pick<Props, 'window' | 'anchor'> & { apply: (value: ExactTimeWindow | undefined) => void }) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <div className={styles.row}>
        <strong>{t('alertInvestigation.range.before')}</strong>
        <span>{t('alertInvestigation.range.after')}</span>
      </div>
      <div className={styles.presets}>
        {[15, 60, 240, 720].map(minutes => {
          const next = alertWindowAt(anchor, minutes);
          return (
            <Button
              size="small"
              key={minutes}
              aria-pressed={next?.from === from && next.to === to}
              onClick={() => apply(next)}
            >
              {formatResolutionDuration(minutes * 60_000, i18n.language)}
            </Button>
          );
        })}
      </div>
    </>
  );
}

function TimeField({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return (
    <label>
      {label}
      <Input
        aria-label={label}
        type="datetime-local"
        step="0.001"
        value={value}
        onChange={event => change(event.target.value)}
      />
    </label>
  );
}
