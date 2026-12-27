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

import { Button, Flex } from 'antd';
import { useTranslation } from 'react-i18next';
import { type ServicesQuery } from '@/shared/navigation/services-path';
import { ServiceDetailHeader } from './service-detail-header';
import { OperationalPage, OperationalPageHeading, OperationalStatePanel } from '@/shared/operational-page';
import { useServiceChanges } from '../controller/use-service-changes';
import { ServiceSections } from '../components/service-sections';
import { exactChangeQuery } from '../model/service-changes';
import type { ServiceRuntimeSlot } from '../components/service-runtime-section';
import type { ChangeSlots } from '../model/change-slots';
import { ServiceChangeWorkspace } from './service-change-workspace';
import styles from '../components/services-view.module.css';

type Props = ChangeSlots & ServiceRuntimeSlot & { query: ServicesQuery };
type State = ReturnType<typeof useServiceChanges>;

export function ServiceChangesPage({ query, ...slots }: Props) {
  const { t } = useTranslation();
  const state = useServiceChanges(query);
  const { open, data, deployment } = state;
  const identity = data?.identity;
  const tabQuery = query.entityId ? query : (deployment ?? query);
  return (
    <div className={styles.pageInset} data-service-changes>
      <OperationalPage mode="workspace" inset="compact" alignControls>
        <OperationalPageHeading level={1}>{t('services.changes.title')}</OperationalPageHeading>
        <ServiceDetailHeader query={query} identity={identity} loading={state.read.isFetching} />
        <ServiceSections query={tabQuery} open={open} />
        {data?.state === 'ready' && identity && deployment ? (
          <ServiceChangeWorkspace
            {...slots}
            key={JSON.stringify([data.workspaceId, identity, data.entityId, data.start, data.end])}
            data={data}
            identity={identity}
            query={deployment}
            select={state.select}
          />
        ) : (
          <ChangeState state={state} query={query} />
        )}
      </OperationalPage>
    </div>
  );
}

function ChangeState({ state, query }: { state: State; query: ServicesQuery }) {
  const { t } = useTranslation();
  const { read, open, data } = state;
  if (!state.window) return <OperationalStatePanel kind="error" title={t('services.invalidWindow')} />;
  if (!state.scope) return <OperationalStatePanel kind="error" title={t('services.state.invalid')} />;
  if (read.isError || !state.workspace)
    return (
      <OperationalStatePanel
        kind="unavailable"
        title={t('services.changes.unavailable')}
        action={<Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>}
      />
    );
  if (!data) return <OperationalStatePanel kind="loading" title={t('services.state.loading')} />;
  const ambiguous = data.state === 'ambiguous';
  return (
    <OperationalStatePanel
      kind="empty"
      title={t(ambiguous ? 'services.changes.choose' : 'services.changes.unbound')}
      description={t(ambiguous ? 'services.changes.chooseHint' : 'services.changes.unboundHint')}
      action={
        data.candidates.length > 0 && (
          <Flex gap="small" wrap>
            {data.candidates.map(identity => (
              <Button key={JSON.stringify(identity)} onClick={() => open(exactChangeQuery(query, identity))}>
                {[identity.serviceName, identity.serviceNamespace ?? '—', identity.environment ?? '—'].join(' / ')}
              </Button>
            ))}
          </Flex>
        )
      }
    />
  );
}
