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

import { normalizeDeliveryUrl, type RepositoryProvider } from '@/shared/service-catalog/delivery-url';
import type { DeploymentEvent } from './service-changes';

export const providerLabels = { github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea' };

export type DeliveryIdentity = {
  serviceName: string;
  serviceNamespace?: string | undefined;
  environment?: string | undefined;
};

type CodeLocation = {
  id: string;
  provider: RepositoryProvider;
  repositoryUrl: string;
  paths: string[];
};

type Pipeline = { id: string; url: string };

export type DeliveryReview = Pick<
  DeploymentEvent,
  'version' | 'repositoryUrl' | 'pipelineId' | 'runUrl' | 'jobUrl' | 'deploymentUrl'
>;

export type DeliverySettings = {
  locations: CodeLocation[];
  pipelines: Pipeline[];
  suggestions: Pick<CodeLocation, 'repositoryUrl' | 'paths'>[];
  fingerprints: string[];
};

export type DeliverySettingsSnapshot = DeliverySettings & { revision: string };

export type DeliveryUpdate = {
  locations: (Omit<CodeLocation, 'id'> & { id?: string })[];
  pipelines: Pipeline[];
};

export type DeliveryEdit =
  | { kind: 'repository'; id?: string; provider: CodeLocation['provider']; repositoryUrl: string; paths: string }
  | ({ kind: 'pipeline'; originalId?: string } & Pipeline)
  | { kind: 'removeLocation' | 'removePipeline'; id: string };

export type DeliveryChange = { update: DeliveryUpdate } | { removeId: string };
type EditError =
  'invalidUrl' | 'invalidPaths' | 'invalidId' | 'duplicateRepository' | 'duplicatePipeline' | 'stale' | 'limit';
type DeliveryPlan = DeliveryChange | { error: EditError };

export const deliveryLimit = 32;

export function validDeliveryPath(path: string) {
  return (
    path.length <= 512 &&
    path.split('/').every(part => part !== '.' && part !== '..' && /^[\p{L}\p{N}._*?@+[\]{},!-]+$/u.test(part))
  );
}

export function validPipelineId(id: string) {
  return /^[a-zA-Z0-9][\w.:/@-]{0,127}$/u.test(id) && !id.includes('//') && !id.includes('..');
}

export function planDeliveryEdit(settings: DeliverySettings, edit: DeliveryEdit): DeliveryPlan {
  const { locations, pipelines } = settings;
  if (edit.kind === 'repository') return planRepository(settings, edit);
  if (edit.kind === 'pipeline') return planPipeline(settings, edit);
  if (edit.kind === 'removeLocation') {
    return locations.some(row => row.id === edit.id) ? { removeId: edit.id } : { error: 'stale' };
  }
  const remaining = pipelines.filter(row => row.id !== edit.id);
  if (remaining.length === pipelines.length) return { error: 'stale' };
  return { update: { locations, pipelines: remaining } };
}

function planRepository(
  { locations, pipelines }: DeliverySettings,
  edit: Extract<DeliveryEdit, { kind: 'repository' }>
): DeliveryPlan {
  const repositoryUrl = normalizeDeliveryUrl(edit.repositoryUrl, edit.provider);
  if (!repositoryUrl) return { error: 'invalidUrl' };
  const paths = edit.paths
    .split('\n')
    .map(path => path.trim())
    .filter(Boolean);
  if (paths.length > deliveryLimit || !paths.every(validDeliveryPath)) return { error: 'invalidPaths' };
  if (locations.some(row => row.id !== edit.id && row.repositoryUrl.toLowerCase() === repositoryUrl.toLowerCase()))
    return { error: 'duplicateRepository' };
  const location = { provider: edit.provider, repositoryUrl, paths };
  if (!edit.id) {
    if (locations.length >= deliveryLimit) return { error: 'limit' };
    return { update: { locations: [...locations, location], pipelines } };
  }
  if (!locations.some(row => row.id === edit.id)) return { error: 'stale' };
  return {
    update: { locations: locations.map(row => (row.id === edit.id ? { id: row.id, ...location } : row)), pipelines }
  };
}

function planPipeline(
  { locations, pipelines }: DeliverySettings,
  edit: Extract<DeliveryEdit, { kind: 'pipeline' }>
): DeliveryPlan {
  const id = edit.id.trim();
  if (!validPipelineId(id)) return { error: 'invalidId' };
  const url = normalizeDeliveryUrl(edit.url);
  if (!url) return { error: 'invalidUrl' };
  if (pipelines.some(row => row.id !== edit.originalId && row.id === id)) return { error: 'duplicatePipeline' };
  if (!edit.originalId) {
    if (pipelines.length >= deliveryLimit) return { error: 'limit' };
    return { update: { locations, pipelines: [...pipelines, { id, url }] } };
  }
  if (!pipelines.some(row => row.id === edit.originalId)) return { error: 'stale' };
  return { update: { locations, pipelines: pipelines.map(row => (row.id === edit.originalId ? { id, url } : row)) } };
}

function ciVariable(key: string, value?: string) {
  if (!value) return 'unset ' + key;
  return 'export ' + key + "='" + value.replaceAll("'", "'\\''") + "'";
}

export function deliveryEventExample({ serviceName, serviceNamespace, environment }: DeliveryIdentity) {
  return [
    'set +x',
    'set -eu',
    ciVariable('HB_SERVICE_NAME', serviceName),
    ciVariable('HB_SERVICE_NAMESPACE', serviceNamespace),
    ciVariable('HB_ENVIRONMENT', environment),
    ': "${HB_SOURCE:?}" "${HB_PIPELINE_ID:?}" "${HB_ATTEMPT:?}" "${HB_STATUS:?}"',
    ': "${HB_VERSION:?}" "${HB_REPOSITORY_URL:?}" "${HB_COMMIT_SHA:?}"',
    'bash script/ci/hertzbeat-delivery.sh prepare delivery.json',
    'bash script/ci/hertzbeat-delivery.sh send delivery.json'
  ].join('\n');
}

export function deliverySettingKey(key: string) {
  return 'services.deliverySettings.' + key;
}
