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

import { useQuery } from '@tanstack/react-query';
import { useSharedTimeOptional } from '@/shared/time';
import { loadMonitorInvestigation } from '../api/monitor-api';
import { monitorQueryKeys } from './monitor-query-keys';

export function useServiceMonitorEvidence(id: string, entity: string, start: number, end: number) {
  const window = { from: start, to: end };
  const monitor = Number(id);
  const revision = useSharedTimeOptional()?.refreshRevision ?? 0;
  const read = useQuery({
    queryKey: monitorQueryKeys.serviceProbe(monitor, window, entity, revision),
    queryFn: ({ signal }) => loadMonitorInvestigation(monitor, window, signal),
    enabled: Number.isSafeInteger(monitor) && monitor > 0,
    retry: false
  });
  const binding = read.data?.binding;
  const verified = !read.isError && binding?.state === 'ready' && String(binding.identity.entityId) === entity;
  return { loading: read.isLoading, snapshot: verified ? read.data : undefined };
}
