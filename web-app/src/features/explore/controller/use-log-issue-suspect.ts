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
import { issueSuspectPath, readIssueSuspect } from '../api/log-issue-suspect';
import { issueQueryKey } from './use-log-error-issues';
import type { IssueRequest } from './log-issue-request';

export type { MatchedCommit } from '../api/log-issue-suspect';

export function useLogIssueSuspect(id: string, request: IssueRequest, open: boolean) {
  const path = issueSuspectPath(request.scope, id);
  return useQuery({
    queryKey: issueQueryKey(request, path),
    queryFn: ({ signal }) => readIssueSuspect(path, signal),
    enabled: open,
    // The first retained occurrence can change when a different release of the same issue is read.
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false
  });
}
