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

import { Tabs } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { validServiceChangeHints, type ServicesQuery } from '@/shared/navigation/services-path';

type Props = {
  query: ServicesQuery;
  open: (query: ServicesQuery) => void;
  actions?: ReactNode;
};

export function ServiceSections({ query, open, actions }: Props) {
  const { t } = useTranslation();
  const active = query.section === 'changes';
  return (
    <Tabs
      activeKey={active ? 'changes' : 'overview'}
      items={[
        {
          key: 'overview',
          label: t('services.overview'),
          disabled: active && !query.entityId && (!query.observed || !!query.resolve)
        },
        { key: 'changes', label: t('services.changes.title'), disabled: !validServiceChangeHints(query) }
      ]}
      tabBarExtraContent={actions}
      onChange={key =>
        open(
          key === 'changes'
            ? { ...query, section: 'changes' }
            : { ...query, section: undefined, resolve: undefined, deploymentEvent: undefined, inspect: undefined }
        )
      }
    />
  );
}
