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

import { RightOutlined } from '@ant-design/icons';
import { Grid, Table, type TableProps } from 'antd';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { OperationalStatePanel } from '@/shared/operational-page/operational-page';
import { pageSelectionLabels } from '@/shared/table-selection';

import styles from '../shared/alert-center.module.css';
import type { AlertCenterActionPolicy } from '../model/alert-capability-model';
import { alertPageSizes, type AlertGroup } from '../model/alert-model';
import type { AlertListState } from '../model/alert-center-view-model';
import { alertCenterColumns } from './alert-center-columns';
import type { AlertGroupExpansion } from './alert-center-identity';
import { AlertCenterGroupDetails } from './alert-center-group-details';
import { alertCenterRowSelection } from './alert-center-row-selection';
import { AlertCenterRetryButton } from './alert-center-retry-button';

type Translator = (key: string) => string;

type AlertCenterResultsProps = {
  actionPolicy: AlertCenterActionPolicy;
  onAcknowledge: (group: AlertGroup) => void | Promise<unknown>;
  busy: boolean;
  state: AlertListState;
  pageIndex: number;
  pageSize: number;
  selectedIds: number[];
  onPageChange: (page: number, pageSize: number) => void;
  onRemove: (group: AlertGroup) => void | Promise<unknown>;
  onReopen: (group: AlertGroup) => void | Promise<unknown>;
  onResolve: (group: AlertGroup) => void | Promise<unknown>;
  onUnacknowledge: (group: AlertGroup) => void | Promise<unknown>;
  onSelectIds: (ids: number[]) => void;
  retry: () => unknown;
};

export function AlertCenterResults(props: AlertCenterResultsProps) {
  const { actionPolicy, busy, state, pageSize } = props;
  const { t } = useTranslation();
  const compact = Grid.useBreakpoint().lg === false;
  const [expandedIds, setExpandedIds] = useState<number[]>([]);
  const fallback = renderResultFallback(state, t, props.retry);
  if (fallback) return fallback;

  const records = state.kind === 'ready' ? state.records : [];
  const rowSelection = alertCenterRowSelection(
    actionPolicy,
    busy,
    records,
    props.selectedIds,
    props.onSelectIds,
    pageSelectionLabels(t)
  );
  const expansion: AlertGroupExpansion = {
    expandedIds,
    onExpand: (expanded, group) => {
      setExpandedIds(ids => {
        if (!expanded) return ids.filter(id => id !== group.id);
        return ids.includes(group.id) ? ids : [...ids, group.id];
      });
    }
  };
  const actions = {
    acknowledge: props.onAcknowledge,
    remove: props.onRemove,
    resolve: props.onResolve,
    reopen: props.onReopen,
    unacknowledge: props.onUnacknowledge
  };
  return (
    <div className={styles.resultSurface} data-alert-workbench data-compact={compact}>
      <Table<AlertGroup>
        className={styles.alertTable ?? ''}
        rowKey="id"
        size="small"
        loading={state.kind === 'loading'}
        dataSource={records}
        tableLayout={compact ? 'fixed' : 'auto'}
        columns={alertCenterColumns({ t, actionPolicy, busy, actions, expansion, compact })}
        {...(rowSelection ? { rowSelection } : {})}
        expandable={tableExpansion(expansion, t)}
        pagination={{
          current: props.pageIndex + 1,
          disabled: busy,
          pageSize,
          pageSizeOptions: [...alertPageSizes],
          showSizeChanger: true,
          total: state.kind === 'ready' ? state.total : 0,
          onChange: props.onPageChange
        }}
      />
    </div>
  );
}

function tableExpansion(
  expansion: AlertGroupExpansion,
  t: Translator
): NonNullable<TableProps<AlertGroup>['expandable']> {
  return {
    columnTitle: <span className={styles.srOnly}>{t('alert.expandDetails')}</span>,
    columnWidth: 36,
    expandedRowKeys: expansion.expandedIds,
    expandIcon: ({ expanded, expandable, onExpand, record }) =>
      expandable ? (
        <button
          type="button"
          className={styles.expandButton}
          aria-label={t(expanded ? 'alert.collapseDetails' : 'alert.expandDetails')}
          aria-expanded={expanded}
          onClick={event => {
            event.stopPropagation();
            onExpand(record, event);
          }}
        >
          <RightOutlined className={styles.expandIcon} aria-hidden="true" />
        </button>
      ) : (
        <span className={styles.expandPlaceholder} aria-hidden="true" />
      ),
    expandedRowRender: group => <AlertCenterGroupDetails alerts={group.alerts} />,
    onExpand: expansion.onExpand,
    rowExpandable: group => group.alerts.length > 0
  };
}

function renderResultFallback(state: AlertListState, t: Translator, retry: () => unknown): ReactNode {
  if (state.kind === 'empty') return <OperationalStatePanel kind="empty" title={t('alert.empty')} />;
  if (state.kind !== 'permission' && state.kind !== 'unavailable' && state.kind !== 'error') return null;
  return (
    <OperationalStatePanel
      kind={state.kind}
      title={t(alertListFailureMessageKey(state.kind))}
      action={<AlertCenterRetryButton onClick={retry} />}
    />
  );
}

function alertListFailureMessageKey(kind: 'permission' | 'unavailable' | 'error') {
  if (kind === 'permission') return 'common.permission.roleRequiredDescription';
  if (kind === 'unavailable') return 'alert.listUnavailable';
  return 'alert.listLoadFailed';
}
