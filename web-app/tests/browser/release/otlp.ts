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

import { evidence, expect } from './browser';
import { python } from './managed';
import { signals, type Session, type Signal, type Scope } from './wizard';
import { type Sample } from './readback';

type Batch = {
  metric: string;
  value: number;
  log: string;
  span: string;
  traceId: string;
  spanId: string;
  time: number;
  endpoint: string;
  sent: { signal: Signal }[];
};
type Control = keyof Scope | 'time' | 'none';

export async function send(
  s: Session,
  wire: 'grpc' | 'http',
  id: string,
  kinds: Signal[] = signals,
  wrong: Control = 'none'
) {
  const mark = s.tag.replaceAll('-', '_') + '_' + id;
  const external = s.recipe === 'opentelemetry_collector';
  const v = await python<Batch>('sender', { wire, tag: s.tag, mark, kinds, wrong, service: s.service, external });
  expect(v.endpoint).toBe('127.0.0.1:' + (wire === 'grpc' ? '4317' : '4318'));
  expect(v.sent.map(x => x.signal).sort()).toEqual([...kinds].sort());
  expect(v.traceId).toMatch(/^[0-9a-f]{32}$/);
  evidence(s.tag + '-send-' + id, v);
  const samples: Sample[] = [
    { signal: 'metrics', metric: v.metric, value: v.value },
    { signal: 'logs', marker: v.log, traceId: v.traceId },
    { signal: 'traces', marker: v.span, traceId: v.traceId }
  ];
  const identity = { ...s.service };
  if (wrong !== 'none' && wrong !== 'time') identity[wrong] += '-other';
  return { v, samples: samples.filter(sample => kinds.includes(sample.signal)), identity };
}
