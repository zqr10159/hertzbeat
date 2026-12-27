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

import { phaseEvidence, phaseQuery, deploymentPlan, type Phase, type PhaseEvidence } from '../model/rollback-evidence';
import type { ChangeContext, Release } from '../model/service-changes';
import { useChangeWindow } from './use-service-changes';

export function usePhaseEvidence(phase: Phase | undefined): PhaseEvidence {
  const { read, scope } = useChangeWindow(phase && phaseQuery(phase), phase?.workspaceId);
  if (!phase || !scope) return { kind: phase && phase.end <= phase.start ? 'outside' : 'unverified' };
  if (read.isFetching || read.isPending) return { kind: 'loading' };
  if (read.isError) return { kind: 'unavailable' };
  return phaseEvidence(phase, read.data);
}

export function useDeploymentEvidence(data: ChangeContext, rows: Release[], selected: Release | undefined) {
  const plan = deploymentPlan(data, rows, selected);
  const baseline = usePhaseEvidence(plan?.baseline);
  const before = usePhaseEvidence(plan?.before);
  const after = usePhaseEvidence(plan?.after);
  if (!plan) return;
  return {
    restoredArtifact: plan.restoredArtifact,
    baseline: plan.baseline && { ...plan.baseline, evidence: baseline },
    before: { ...plan.before, evidence: before },
    after: plan.after && { ...plan.after, evidence: after }
  };
}
