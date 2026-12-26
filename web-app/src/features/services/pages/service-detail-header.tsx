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

import { Button, Flex, Select, Tag } from 'antd';
import { ReloadOutlined, ArrowLeftOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { formatZonedTimeRange, globalTimeRanges, type GlobalTimeRange } from '@/shared/time';
import { OperationalPageHeader } from '@/shared/operational-page';
import { useServiceDetailHeader } from '../controller/use-service-changes';
import type { ChangeIdentity } from '../model/service-changes';
import styles from '../components/services-view.module.css';

type Props = { query: ServicesQuery; loading: boolean; identity?: ChangeIdentity | null | undefined };
export function ServiceDetailHeader({ query, loading, identity }: Props) {
  const state = useServiceDetailHeader(query);
  const { origin, directory, window } = state;
  const { t } = useTranslation();
  const { serviceName, serviceNamespace, environment } = identity ?? query;
  return (
    <>
      <Link state={origin?.state} to={origin?.path ?? directory}>
        <ArrowLeftOutlined aria-hidden /> {t(origin?.label ?? 'services.directory')}
      </Link>
      <OperationalPageHeader
        title={<ServiceTitle name={serviceName} namespace={serviceNamespace} environment={environment} />}
        description={
          window && (
            <span className={styles.window}>
              {formatZonedTimeRange(window.from, window.to, { date: true, timeZone: query.timeZone ?? 'UTC' })}
            </span>
          )
        }
        actions={<RangeControls state={state} loading={loading} />}
      />
    </>
  );
}

function ServiceTitle({
  name,
  namespace,
  environment
}: {
  name: string | undefined;
  namespace: string | null | undefined;
  environment: string | null | undefined;
}) {
  const { t } = useTranslation();
  return (
    <Flex align="center" gap="small" wrap>
      <span>{name ?? t('services.changes.title')}</span>
      {namespace && <Tag>{namespace}</Tag>}
      {environment && <Tag>{environment}</Tag>}
    </Flex>
  );
}

function RangeControls({ state, loading }: { state: ReturnType<typeof useServiceDetailHeader>; loading: boolean }) {
  const { t } = useTranslation();
  return (
    <Flex gap="small" wrap>
      <Select<GlobalTimeRange | 'exact'>
        aria-label={t('services.timeRange')}
        value="exact"
        options={[
          { value: 'exact', label: t('services.exactWindow') },
          ...globalTimeRanges.map(value => ({ value, label: t('shell.time.rangeOption', { range: value }) }))
        ]}
        onChange={range => {
          if (range !== 'exact') state.changeRange(range);
        }}
        popupMatchSelectWidth={false}
      />
      <Button icon={<ReloadOutlined />} onClick={state.refresh} loading={loading}>
        {t('common.refresh')}
      </Button>
    </Flex>
  );
}
