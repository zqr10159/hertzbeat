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

export type DeliveryIdentity = {
  serviceName: string;
  serviceNamespace?: string | undefined;
  environment?: string | undefined;
};

type CodeLocation = {
  id: string;
  provider: 'github' | 'gitlab';
  repositoryUrl: string;
  paths: string[];
};

type Pipeline = { id: string; url: string };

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
export const deliveryUrlLength = 2048;

type LinkKind = 'pipeline' | 'suggestion' | CodeLocation['provider'];

export function normalizeDeliveryUrl(raw: string, kind: LinkKind = 'pipeline') {
  const value = raw.trim();
  if (value.length > deliveryUrlLength || !/^https:\/\/[^/]/iu.test(value)) return;
  if (/[\\\s%?#@]|\p{Cc}|\/\.{1,2}(?:\/|$)|:(?:\/|$)/u.test(value.slice(8))) return;
  try {
    const url = new URL(value);
    if (url.hostname.endsWith('.') || url.port === '0') return;
    const path = url.pathname.replace(/\/$/u, '');
    if (path && !/^(?:\/[\w.~-]+)+$/u.test(path)) return;
    if (kind === 'pipeline') return url.origin + path;
    const repo = path.replace(/\.git$/u, '');
    if (validRepository(url.hostname, repo, kind)) return url.origin + repo;
  } catch {
    return;
  }
}

function validRepository(host: string, path: string, kind: LinkKind) {
  if (host === 'gitlab.com' && kind === 'github') return false;
  if (host === 'github.com' && kind === 'gitlab') return false;
  const parts = path.slice(1).split('/');
  if ((host === 'github.com' || kind === 'github') && parts.length !== 2) return false;
  return parts.length >= 2 && parts.every(part => part !== '-' && !part.endsWith('.') && /^[\w.-]+$/u.test(part));
}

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

export function deliveryEventExample(
  endpoint: string,
  { serviceName, serviceNamespace, environment }: DeliveryIdentity
) {
  const identity = JSON.stringify({ serviceName, serviceNamespace, environment }).replaceAll("'", "'\\''");
  return [
    "payload=$(jq -n --argjson service '" + identity + "' '",
    '  $service + {',
    '    eventId: env.HB_EVENT_ID, source: env.HB_SOURCE,',
    '    time: (env.HB_TIME_MS | tonumber),',
    '    version: env.HB_VERSION, status: env.HB_STATUS,',
    '    repositoryUrl: env.HB_REPOSITORY_URL, commitSha: env.HB_COMMIT_SHA,',
    '    pipelineId: env.HB_PIPELINE_ID, runUrl: env.HB_RUN_URL',
    '  } | with_entries(select(.value != null))',
    "') &&",
    'curl --fail-with-body --request POST \\',
    '  "${HERTZBEAT_URL}' + endpoint + '" \\',
    '  --header "Authorization: Bearer ${HERTZBEAT_TOKEN}" \\',
    "  --header 'Content-Type: application/json' \\",
    '  --data-binary "$payload"'
  ].join('\n');
}
