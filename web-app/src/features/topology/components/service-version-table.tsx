/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { VersionPair } from '../model/service-version-comparison';
import styles from './service-version-comparison.module.css';
import table from './service-map-dependency-table.module.css';

type ComparisonRow = { name: string; label: string; baseline: ReactNode; comparison: ReactNode; change: ReactNode };

export function VersionComparisonTable({
  heading,
  dimension,
  pair,
  rows,
  showChanges,
  total
}: {
  heading: string;
  dimension: string;
  pair: VersionPair;
  rows: ComparisonRow[];
  showChanges: boolean;
  total?: number | undefined;
}) {
  const { t } = useTranslation();
  return (
    <section className={styles.section} aria-label={heading}>
      <h3>{heading}</h3>
      {rows.length ? (
        <table className={table.measurements} data-changes={showChanges} data-grouped={total != null}>
          <thead>
            <tr>
              <th scope="col">{dimension}</th>
              <th scope="col">{pair.baseline}</th>
              <th scope="col">{pair.comparison}</th>
              {showChanges && <th scope="col">{t('serviceMap.context.comparisonChange')}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.name}>
                <th scope="row">{row.label}</th>
                <td>{row.baseline ?? '—'}</td>
                <td>{row.comparison ?? '—'}</td>
                {showChanges && <td>{row.change ?? '—'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>{t('serviceMap.noSamples')}</p>
      )}
      {total != null && total > rows.length && (
        <small>{t('serviceMap.context.comparisonCount', { shown: rows.length, total })}</small>
      )}
    </section>
  );
}
