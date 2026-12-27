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

import { deliveryLinks } from '../model/delivery-links';
import { runtimeQuery, runtimeBuild, runtimeRevision, type RuntimeCommitScope } from '../model/runtime-commit';
import { useDeliverySettings } from './use-delivery-settings';
import { useServiceChangeRead } from './use-service-changes';

export type RuntimeCommit = {
  state: 'idle' | 'loading' | 'verified' | 'unverified' | 'unavailable';
  repository?: string | undefined;
  commit?: string | undefined;
  run?: ReturnType<typeof runtimeBuild>;
};

export function useRuntimeCommit(scope: RuntimeCommitScope | undefined): RuntimeCommit {
  const query = scope && runtimeQuery(scope);
  const { read, data, workspace } = useServiceChangeRead(query ?? {});
  const revision = read.isFetching ? undefined : runtimeRevision(scope, data);
  const entity = revision ? (data?.entityId ?? undefined) : undefined;
  const settings = useDeliverySettings(workspace ?? '', entity);
  if (!scope) return { state: 'idle' };
  if (!query) return { state: 'unverified' };
  if (!workspace) return { state: 'unavailable' };
  return resolveCommit({ read, data, revision, settings, scope });
}

type Resolution = Pick<ReturnType<typeof useServiceChangeRead>, 'read' | 'data'> & {
  revision: ReturnType<typeof runtimeRevision>;
  scope: RuntimeCommitScope;
  settings: ReturnType<typeof useDeliverySettings>;
};

function resolveCommit({ read, data, revision, settings, scope }: Resolution): RuntimeCommit {
  if (read.isError) return { state: 'unavailable' };
  if (read.isFetching || !data) return { state: 'loading' };
  if (!revision || !data.entityId) return { state: data.telemetry === 'unavailable' ? 'unavailable' : 'unverified' };
  if (settings.isError) return { state: 'unavailable' };
  if (settings.isFetching || !settings.data) return { state: 'loading' };
  const { repository, commit } = deliveryLinks(revision, settings.data);
  return commit && repository
    ? { state: 'verified', repository, commit, run: runtimeBuild(scope, data, settings.data) }
    : { state: 'unverified' };
}
