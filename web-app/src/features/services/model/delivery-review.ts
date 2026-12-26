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

import { normalizeDeliveryUrl } from '@/shared/service-catalog/delivery-url';
import { validPipelineId, type DeliveryReview, type DeliverySettings } from './delivery-settings';

type PipelineDraft = { id: string; url: string; observed?: string | undefined; originalId?: string };

// A narrow draft for a numbered run. A saved pipeline must never be broadened on the operator's behalf.
function draftBase(observed: string | undefined) {
  if (!observed) return '';
  return new URL(observed).pathname.split('/').length > 3 ? observed.replace(/\/\d+$/u, '') : observed;
}

function reviewPipeline(settings: DeliverySettings, event?: DeliveryReview): PipelineDraft | undefined {
  const id = event?.pipelineId;
  if (!id || !validPipelineId(id)) return;
  const saved = settings.pipelines.find(item => item.id === id);
  const targets = [event.runUrl, event.jobUrl, event.deploymentUrl]
    .map(value => value && normalizeDeliveryUrl(value))
    .filter((value): value is string => !!value);
  if (!saved) return { id, url: draftBase(targets[0]), observed: targets[0] };
  const observed = targets.find(value => value !== saved.url && !value.startsWith(saved.url + '/'));
  if (observed) return { id, originalId: id, url: saved.url, observed };
}

export function deliverySuggestions(settings: DeliverySettings, event?: DeliveryReview) {
  const { locations, fingerprints } = settings;
  const url = event?.repositoryUrl && normalizeDeliveryUrl(event.repositoryUrl, 'suggestion');
  const suggestions = settings.suggestions.filter(
    item => !locations.some(row => row.repositoryUrl === item.repositoryUrl)
  );
  const unbound = url && !locations.some(row => row.repositoryUrl === url);
  if (url && unbound && !suggestions.some(item => item.repositoryUrl === url))
    suggestions.unshift({ repositoryUrl: url, paths: [] });
  const report = reviewPipeline(settings, event);
  const pipelines: PipelineDraft[] = fingerprints
    .filter(id => id !== report?.id && !settings.pipelines.some(row => row.id === id))
    .map(id => ({ id, url: '' }));
  if (report) pipelines.unshift(report);
  return { suggestions, pipelines, version: unbound || report ? event?.version : undefined };
}
