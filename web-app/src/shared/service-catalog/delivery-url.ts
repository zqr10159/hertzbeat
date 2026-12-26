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

type LinkKind = 'pipeline' | 'suggestion' | 'github' | 'gitlab';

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
