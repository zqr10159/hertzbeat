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

import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiMessageError } from '@/core/http/api-message';
import {
  deleteDeliveryLocation,
  deliveryEventsEndpoint,
  readDeliverySettings,
  writeDeliverySettings
} from '../api/delivery-settings';
import {
  deliveryEventExample,
  planDeliveryEdit,
  type DeliveryChange,
  type DeliveryEdit,
  type DeliveryIdentity,
  type DeliverySettingsSnapshot
} from '../model/delivery-settings';
import { servicesQueryKeys } from './services-query-keys';

export function useDeliverySettings(workspaceId: string, entityId: string | undefined) {
  return useQuery({
    queryKey: servicesQueryKeys.deliverySettings(workspaceId, entityId),
    queryFn: workspaceId && entityId ? ({ signal }) => readDeliverySettings(entityId, signal) : skipToken,
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
}

class StaleSettings extends Error {}

function readFailureKey(error: unknown) {
  if (error instanceof ApiMessageError) {
    if (error.status === 403) return 'common.permission.roleRequiredTitle';
    if (error.status === 404) return 'services.state.missing';
  }
  return 'services.deliverySettings.readFailed';
}

function deliveryFailure(error: unknown) {
  if (error instanceof StaleSettings) return 'stale';
  if (error instanceof ApiMessageError) {
    if (error.status === 404 || error.status === 409 || error.status === 412) return 'stale';
    if (error.status === 403) return 'forbidden';
    if (error.status === 400 || error.status === 413) return 'rejected';
  }
  return 'saveFailed';
}

function useDeliveryMutation(
  workspaceId: string,
  entityId: string,
  refetch: ReturnType<typeof useDeliverySettings>['refetch']
) {
  const client = useQueryClient();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useMutation({
    retry: false,
    mutationFn: async ({ baseline, change }: { baseline: string; change: DeliveryChange }) => {
      // Recheck scope before sending, then let the server compare the original revision under its row lock.
      const fresh = await refetch({ throwOnError: true });
      if (!mounted.current || fresh.data?.revision !== baseline) throw new StaleSettings();
      return 'removeId' in change
        ? deleteDeliveryLocation(entityId, change.removeId, baseline)
        : writeDeliverySettings(entityId, change.update, baseline);
    },
    onSuccess: async settings => {
      const queryKey = servicesQueryKeys.deliverySettings(workspaceId, entityId);
      if (!mounted.current) return client.invalidateQueries({ queryKey, exact: true });
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueriesData({ queryKey, exact: true }, settings);
    }
  });
}

type Draft = { baseline: string; edit: DeliveryEdit; attempted: boolean };

function draftState(draft: Draft | undefined, data: DeliverySettingsSnapshot | undefined, error: unknown) {
  const plan = draft && data && planDeliveryEdit(data, draft.edit);
  const failure = error ? deliveryFailure(error) : undefined;
  const stale = Boolean(draft && data && data.revision !== draft.baseline) || failure === 'stale';
  const problem = draft?.attempted && plan && 'error' in plan ? plan.error : failure;
  return { plan, stale, problem };
}

export function useDeliverySettingsDrawer(scope: DeliveryIdentity & { workspaceId: string; entityId: string }) {
  const { workspaceId, entityId } = scope;
  const read = useDeliverySettings(workspaceId, entityId);
  const save = useDeliveryMutation(workspaceId, entityId, read.refetch);
  const [draft, setDraft] = useState<Draft>();
  const data = read.data;
  const { plan, stale, problem } = draftState(draft, data, save.error);

  function start(edit: DeliveryEdit) {
    if (!data || read.isFetching) return;
    save.reset();
    setDraft({ baseline: data.revision, edit, attempted: false });
  }

  function change(edit: DeliveryEdit) {
    if (!draft || save.isPending || stale) return;
    save.reset();
    setDraft({ ...draft, edit });
  }

  function cancel() {
    setDraft(undefined);
    save.reset();
  }

  function submit() {
    if (!draft || !plan || stale || read.isFetching || save.isPending) return;
    if ('error' in plan) {
      setDraft({ ...draft, attempted: true });
      return;
    }
    save.mutate({ baseline: draft.baseline, change: plan }, { onSuccess: () => setDraft(undefined) });
  }

  function retry() {
    save.reset();
    void read.refetch();
  }

  function reload() {
    setDraft(undefined);
    retry();
  }

  return {
    read,
    readFailure: readFailureKey(read.error),
    start,
    retry,
    busy: save.isPending,
    saved: save.isSuccess,
    editor: draft && {
      edit: draft.edit,
      change,
      cancel,
      submit,
      problem,
      stale,
      reload,
      busy: save.isPending || read.isFetching
    },
    example: deliveryEventExample(deliveryEventsEndpoint, scope)
  };
}
