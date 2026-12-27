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

import type { ColumnsType } from 'antd/es/table';

import type { AlertCenterActionPolicy } from '../model/alert-capability-model';
import type { AlertGroup, AlertStatus } from '../model/alert-model';
import styles from '../shared/alert-center.module.css';
import {
  AlertIdentityCell,
  CompactAlertRow,
  AlertStatusBadge,
  AlertSeverityBadge,
  type AlertGroupExpansion
} from './alert-center-identity';
import { AlertCenterRowActions } from './alert-center-row-actions';

type Translator = (key: string) => string;

type AlertCenterRowActionHandlers = {
  acknowledge: (group: AlertGroup) => void | Promise<unknown>;
  remove: (group: AlertGroup) => void | Promise<unknown>;
  resolve: (group: AlertGroup) => void | Promise<unknown>;
  reopen: (group: AlertGroup) => void | Promise<unknown>;
  unacknowledge: (group: AlertGroup) => void | Promise<unknown>;
};

type AlertCenterColumnsOptions = {
  t: Translator;
  actionPolicy: AlertCenterActionPolicy;
  busy: boolean;
  actions: AlertCenterRowActionHandlers;
  expansion: AlertGroupExpansion;
  compact: boolean;
};

export function alertCenterColumns(options: AlertCenterColumnsOptions): ColumnsType<AlertGroup> {
  const { t, actionPolicy, busy, actions, expansion, compact } = options;
  if (compact)
    return [
      {
        title: t('alert.name'),
        render: (_value, group) => (
          <CompactAlertRow group={group} expansion={expansion}>
            <AlertCenterRowActions {...actions} actionPolicy={actionPolicy} busy={busy} group={group} />
          </CompactAlertRow>
        )
      }
    ];
  const columns: ColumnsType<AlertGroup> = [
    {
      title: t('alert.name'),
      width: 380,
      render: (_value, row) => <AlertIdentityCell group={row} expansion={expansion} />
    },
    {
      title: t('alert.status.label'),
      dataIndex: 'status',
      width: 126,
      render: (value: AlertStatus) => <AlertStatusBadge status={value} />
    },
    {
      title: t('alert.severity.label'),
      width: 112,
      render: (_value, row) => <AlertSeverityBadge severity={row.commonLabels?.severity} />
    },
    {
      title: t('alert.updated'),
      dataIndex: 'gmtUpdate',
      width: 168,
      render: (value: AlertGroup['gmtUpdate']) => (
        <span className={styles.updatedCell} title={value ? t('alert.serverTimeHint') : undefined}>
          {value ?? '—'}
        </span>
      )
    }
  ];
  return [
    ...columns,
    {
      title: t('common.actions'),
      width: 56,
      render: (_value, group) => (
        <AlertCenterRowActions {...actions} actionPolicy={actionPolicy} busy={busy} group={group} />
      )
    }
  ];
}
