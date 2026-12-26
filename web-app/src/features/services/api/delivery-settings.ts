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

import { z } from 'zod';
import { apiMessageDelete, apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { normalizeDeliveryUrl } from '@/shared/service-catalog/delivery-url';
import {
  deliveryLimit,
  validDeliveryPath,
  validPipelineId,
  type DeliverySettingsSnapshot,
  type DeliveryUpdate
} from '../model/delivery-settings';

export const deliveryEventsEndpoint = '/api/delivery/events';
const entity = z.string().regex(/^[1-9]\d*$/u);
const revision = z.string().regex(/^[a-f0-9]{64}$/u);
const locationId = z.string().regex(/^[A-Za-z0-9][\w.-]{0,63}$/u);
const pipelineId = z.string().refine(validPipelineId);
const paths = z.array(z.string().refine(validDeliveryPath)).max(deliveryLimit);
const suggestion = z.object({
  repositoryUrl: z.string().refine(value => normalizeDeliveryUrl(value, 'suggestion') === value),
  paths
});
const location = z
  .object({ id: locationId, provider: z.enum(['github', 'gitlab']), repositoryUrl: z.string(), paths })
  .refine(row => normalizeDeliveryUrl(row.repositoryUrl, row.provider) === row.repositoryUrl);
const pipeline = z.object({ id: pipelineId, url: z.string().refine(value => normalizeDeliveryUrl(value) === value) });
const settings = z
  .object({
    revision,
    locations: z.array(location).max(deliveryLimit),
    pipelines: z.array(pipeline).max(deliveryLimit),
    suggestions: z.array(suggestion).max(deliveryLimit),
    fingerprints: z.array(pipelineId).max(deliveryLimit)
  })
  .refine(value => new Set(value.locations.map(item => item.id)).size === value.locations.length)
  .refine(
    value => new Set(value.locations.map(item => item.repositoryUrl.toLowerCase())).size === value.locations.length
  )
  .refine(value => new Set(value.pipelines.map(item => item.id)).size === value.pipelines.length);

export function deliverySettingsEndpoint(entityId: string) {
  return '/api/entities/' + entity.parse(entityId) + '/code-locations';
}

function ifMatch(baseline: string) {
  return { headers: { 'If-Match': '"' + revision.parse(baseline) + '"' } };
}

export async function readDeliverySettings(entityId: string, signal: AbortSignal): Promise<DeliverySettingsSnapshot> {
  return settings.parse(await apiMessageGet(deliverySettingsEndpoint(entityId), { signal }));
}

export async function writeDeliverySettings(
  entityId: string,
  { locations, pipelines }: DeliveryUpdate,
  baseline: string
): Promise<DeliverySettingsSnapshot> {
  const path = deliverySettingsEndpoint(entityId);
  return settings.parse(await apiMessagePut(path, { locations, pipelines }, ifMatch(baseline)));
}

export async function deleteDeliveryLocation(
  entityId: string,
  id: string,
  baseline: string
): Promise<DeliverySettingsSnapshot> {
  const path = deliverySettingsEndpoint(entityId) + '/' + locationId.parse(id);
  return settings.parse(await apiMessageDelete(path, ifMatch(baseline)));
}
