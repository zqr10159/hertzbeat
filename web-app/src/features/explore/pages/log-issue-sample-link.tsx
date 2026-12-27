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
import { sampleWindow } from '@/features/topology/navigation';
import { useServiceEvidenceTarget } from '@/shared/navigation/use-service-evidence-target';
import { exploreServicePath } from '@/shared/navigation/service-return-state';
import type { LogExploreQuery } from '../model/explore-query';
import { buildExplorePath } from '../model/explore-url-model';

type Props = { query: LogExploreQuery; nanos: string; uid: string } & (
  { label: string } | { time: string; showUid: boolean }
);

export function LogIssueSampleLink(props: Props) {
  const { query, nanos, uid } = props;
  // Bind the results list first so both return levels refer to the same original selector.
  const list = useServiceEvidenceTarget(buildExplorePath(query));
  if (!list) return <span>{'time' in props ? props.time + ' · ' + uid : uid}</span>;
  const timestamp = Number(BigInt(nanos) / 1_000_000n);
  // A span usually starts before its error log. Keep the investigation window for in-scope
  // samples, but don't expand a query across unrelated releases to reach an older first error.
  const window =
    query.start != null && query.end != null && timestamp >= query.start && timestamp <= query.end
      ? sampleWindow({ from: query.start, to: query.end }, timestamp)
      : { from: timestamp, to: timestamp + 1 };
  const path = buildExplorePath({
    signal: 'logs',
    source: query.source,
    timeRange: query.timeRange,
    timeZone: query.timeZone,
    start: window.from,
    end: window.to,
    logRecordUid: uid,
    returnTo: list.to,
    servicesReturnTo: exploreServicePath(new URL(list.to, 'https://hertzbeat.local').searchParams)
  });
  return (
    <Link to={path} state={list.state} title={uid}>
      {'label' in props ? props.label : props.time + (props.showUid ? ' · ' + uid : '')}
    </Link>
  );
}
