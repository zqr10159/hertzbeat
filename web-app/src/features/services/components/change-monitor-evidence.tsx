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

import { Pagination } from 'antd';
import { Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { ChangeContext } from '../model/service-changes';
import type { ChangeMonitorSlot } from '../model/change-slots';
import styles from './service-changes.module.css';

type Props = ChangeMonitorSlot & { data: ChangeContext; query: ServicesQuery };

export function BoundMonitors({ MonitorEvidence, data, query }: Props) {
  const { t } = useTranslation();
  const { start, end, entityId } = data;
  const [page, changePage] = useState(1);
  const size = 5;
  const current = Math.min(page, Math.ceil(data.monitors.length / size));
  if (!entityId || !data.monitors.length || !MonitorEvidence) return <p>{t('services.changes.noMonitors')}</p>;
  return (
    <Suspense fallback={<p role="status">{t('services.state.loading')}</p>}>
      <p className={styles.hint}>{t('services.changes.monitorScope')}</p>
      {data.monitors.slice((current - 1) * size, current * size).map(monitor => (
        <MonitorEvidence
          key={monitor.id}
          {...monitor}
          {...{ start, end, entityId }}
          anchor={query.anchor}
          timeZone={query.timeZone ?? 'UTC'}
        />
      ))}
      <Pagination
        size="small"
        simple
        hideOnSinglePage
        showSizeChanger={false}
        total={data.monitors.length}
        pageSize={size}
        current={current}
        onChange={changePage}
      />
    </Suspense>
  );
}
