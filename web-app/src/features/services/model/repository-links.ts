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

import type { RepositoryProvider } from '@/shared/service-catalog/delivery-url';

type Routes = {
  commit: string;
  request: string;
  file: string;
  compareTrees?: string;
};

// Only advertise a comparison when the host can show both deployed trees in either direction.
const routes: Record<RepositoryProvider, Routes | undefined> = {
  github: { commit: 'commit', request: 'pull', file: 'blob', compareTrees: 'compare' },
  gitlab: { commit: '-/commit', request: '-/merge_requests', file: '-/blob', compareTrees: '-/compare' },
  gitea: { commit: 'commit', request: 'pulls', file: 'src/commit' },
  git: undefined
};

export function repositoryLinks(repository: string, provider: RepositoryProvider) {
  const paths = routes[provider];
  const full = (sha: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(sha);
  return {
    repository,
    rootOnly: !paths,
    commit(sha?: string | null) {
      if (paths && sha && full(sha)) return repository + '/' + paths.commit + '/' + sha;
    },
    request(number?: string | null) {
      if (paths && number && /^[1-9][0-9]*$/u.test(number)) return repository + '/' + paths.request + '/' + number;
    },
    file(sha: string, path: string, line: number) {
      if (!paths || !full(sha) || !Number.isSafeInteger(line) || line < 1) return;
      if (path.length > 1024 || /[\\\p{Cc}\p{Cs}]/u.test(path)) return;
      const parts = path.split('/');
      if (parts.some(part => !part || part === '.' || part === '..' || part === '.git')) return;
      return repository + '/' + paths.file + '/' + sha + '/' + parts.map(encodeURIComponent).join('/') + '#L' + line;
    },
    compare(left: string, right: string) {
      if (paths?.compareTrees && full(left) && full(right) && left !== right)
        return repository + '/' + paths.compareTrees + '/' + left + '..' + right;
    }
  };
}
