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

import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ServiceEvidenceLink as Link } from '@/shared/navigation/service-evidence-link';
import { formatShortLocalTime } from '@/shared/time';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { pipelineLabel, type Release } from '../model/service-changes';
import type { DeliverySettings } from '../model/delivery-settings';
import { deliveryLinks } from '../model/delivery-links';
import { buildServiceDeploymentPath } from '../model/services-navigation';
import { Outbound, ReleaseStatus } from './change-release';
import styles from './change-history.module.css';

type Props = {
  query: ServicesQuery;
  rows: Release[];
  selected: Release | undefined;
  select: (key: string) => void;
  settings: DeliverySettings | undefined;
  truncated: boolean;
};

export function ChangeHistory(props: Props) {
  const { rows, selected, truncated } = props;
  const { t } = useTranslation();
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = frame.current;
    const row = container?.querySelector('tr[aria-selected=true]');
    if (!container || !row) return;
    const bounds = container.getBoundingClientRect();
    const selectedBounds = row.getBoundingClientRect();
    if (selectedBounds.bottom > bounds.bottom || selectedBounds.top < bounds.top + 38) {
      container.scrollTop += selectedBounds.top - bounds.top - 40;
    }
  }, [selected?.key]);
  if (!rows.length) return null;
  return (
    <section className={styles.history} aria-label={t('services.changes.history')}>
      <h3>{t('services.changes.history')}</h3>
      {truncated && <span>{t('services.changes.truncated')}</span>}
      <div className={styles.frame} ref={frame}>
        <table>
          <thead>
            <tr>
              {['time', 'version', 'commit', 'pipeline', 'status'].map(key => (
                <th key={key} scope="col">
                  {t('services.changes.' + key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <ChangeRow key={row.key} row={row} {...props} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ChangeRow({ query, selected, select, row, settings }: Props & { row: Release }) {
  const { t } = useTranslation();
  const { event } = row;
  const links = deliveryLinks(event, settings);
  const log = row.logUid && buildServiceDeploymentPath(query, { logUid: row.logUid, time: row.time });
  const selectedRow = selected?.key === row.key;
  const time = formatShortLocalTime(row.time, { date: true, timeZone: query.timeZone ?? 'UTC' });
  return (
    <tr
      aria-selected={selectedRow}
      onClick={ev => {
        if (ev.target instanceof Element && !ev.target.closest('a,button')) select(row.key);
      }}
    >
      <td>
        <time>{time}</time>
        {row.previous && <small>{t('services.changes.previous')}</small>}
      </td>
      <td>
        <button
          type="button"
          aria-pressed={selectedRow}
          onClick={() => select(row.key)}
          aria-label={t('services.changes.showRelease', { version: row.version ?? '—', time })}
        >
          {row.version || t('services.changes.noVersion')}
        </button>
      </td>
      <td>
        <code>
          <Outbound url={links.commit}>{event?.commitSha?.slice(0, 8) ?? '—'}</Outbound>
        </code>
      </td>
      <td>
        {log ? (
          <Link to={log}>{t('serviceMap.context.viewEvent')}</Link>
        ) : (
          <Outbound url={links.run}>{pipelineLabel(row, links.run)}</Outbound>
        )}
      </td>
      <td>
        <ReleaseStatus row={row} />
      </td>
    </tr>
  );
}
