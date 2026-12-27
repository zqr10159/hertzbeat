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

import { useTranslation } from 'react-i18next';

import type { CatalogResponse } from '../model/instrumentation-v2-contract';
import { translateBackend } from './instrumentation-i18n';
import styles from './instrumentation-source-directory.module.css';

export function InstrumentationSourceCategoryRail(props: {
  catalog: CatalogResponse;
  groupId?: string;
  onGroup: (groupId: string | undefined) => void;
}) {
  const { t } = useTranslation();
  return (
    <nav className={styles.categoryRail} data-hb-line-tabs="" aria-label={t('instrumentation.v2.directory.categories')}>
      <button type="button" aria-current={props.groupId ? undefined : 'true'} onClick={() => props.onGroup(undefined)}>
        {t('instrumentation.v2.directory.all')} <span>{props.catalog.sources.length}</span>
      </button>
      {props.catalog.groups.map(group => (
        <button
          key={group.id}
          type="button"
          aria-current={props.groupId === group.id ? 'true' : undefined}
          onClick={() => props.onGroup(group.id)}
        >
          {translateBackend(t, group.labelKey)}{' '}
          <span>{props.catalog.sources.filter(source => source.groupIds.includes(group.id)).length}</span>
        </button>
      ))}
    </nav>
  );
}
