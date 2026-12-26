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

export const deliveryUrlLength = 2048;

export const repositoryProviders = ['github', 'gitlab', 'gitea', 'git'] as const;
export type RepositoryProvider = (typeof repositoryProviders)[number];
type LinkKind = 'pipeline' | 'suggestion' | RepositoryProvider;

const publicProviders = new Map<string, RepositoryProvider>([
  ['github.com', 'github'],
  ['gitlab.com', 'gitlab'],
  ['gitea.com', 'gitea']
]);

export function suggestedProvider(repository: string): RepositoryProvider {
  const url = normalizeDeliveryUrl(repository, 'suggestion');
  return (url && publicProviders.get(new URL(url).hostname)) || 'git';
}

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
  const known = publicProviders.get(host);
  if (known && kind !== 'suggestion' && kind !== 'git' && kind !== known) return false;
  const parts = path.slice(1).split('/');
  if ((known === 'github' || kind === 'github' || known === 'gitea') && parts.length !== 2) return false;
  return parts.length >= 2 && parts.every(part => part !== '-' && !part.endsWith('.') && /^[\w.-]+$/u.test(part));
}
