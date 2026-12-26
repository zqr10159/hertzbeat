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

import { Link } from 'react-router-dom';
import { useServiceEvidenceTarget } from '@/shared/navigation/use-service-evidence-target';
import { exploreServicePath } from '@/shared/navigation/service-return-state';
import type { LogExploreQuery } from '../model/explore-query';
import { buildExplorePath } from '../model/explore-url-model';

type Props = { query: LogExploreQuery; nanos: string; uid: string };

export function LogIssueSampleLink({ query, nanos, uid }: Props) {
  // Bind the results list first so both return levels refer to the same original selector.
  const list = useServiceEvidenceTarget(buildExplorePath(query));
  if (!list) return <span>{uid}</span>;
  const start = Number(BigInt(nanos) / 1_000_000n);
  const path = buildExplorePath({
    signal: 'logs',
    source: query.source,
    timeRange: query.timeRange,
    timeZone: query.timeZone,
    start,
    end: start + 1,
    logRecordUid: uid,
    returnTo: list.to,
    servicesReturnTo: exploreServicePath(new URL(list.to, 'https://hertzbeat.local').searchParams)
  });
  return (
    <Link to={path} state={list.state}>
      {uid}
    </Link>
  );
}
