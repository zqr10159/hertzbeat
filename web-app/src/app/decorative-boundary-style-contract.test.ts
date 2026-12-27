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

import { describe, expect, it } from 'vitest';

import conversationNotices from '@/features/ai-workspace/components/agent-workspace-conversation-notices.module.css?raw';
import alertStatus from '@/features/alert/components/alert-investigation-header.module.css?raw';
import alertDeletion from '@/features/alert/components/alert-center-delete-dialog.module.css?raw';
import suspectNotice from '@/features/explore/components/log-issue-suspect.module.css?raw';
import guideInstructions from '@/features/instrumentation/components/instrumentation-instructions.module.css?raw';
import changeSummary from '@/features/services/components/change-summary.module.css?raw';
import noticeRuleEditorStyles from '@/features/alert/notice-rule/components/notice-rule-editor.module.css?raw';
import alertRuleEditorStyles from '@/features/alert/shared/alert-rule-editor.module.css?raw';
import monitorListStyles from '@/features/monitor/components/monitor-list.module.css?raw';
import monitorWorkbenchStyles from '@/features/monitor/components/monitor-metric-workbench.module.css?raw';
import messageServerStyles from '@/features/settings/message-server/pages/message-server-page.module.css?raw';
import objectStoreStyles from '@/features/settings/object-store/components/object-store.module.css?raw';
import statusManagementStyles from '@/features/status/management/components/status-management.module.css?raw';
import formStyles from '@/shared/operational-page/operational-form.module.css?raw';
import tokenStyles from '@/features/settings/token/components/token.module.css?raw';
import notificationWorkspaceStyles from '@/shared/notification-workspace/notification-workspace-navigation.module.css?raw';
import operationalPageStyles from '@/shared/operational-page/operational-page.module.css?raw';

const horizontalBorder = /border-(?:top|bottom|block)(?:-(?:start|end))?\s*:/;

function ruleBody(css: string, selector: RegExp) {
  const body = css.match(selector)?.groups?.body;
  expect(body).toBeDefined();
  return body ?? '';
}

describe('decorative boundary style contract', () => {
  it('keeps incident and guidance messages free of decorative leading stripes', () => {
    const messages = [
      ruleBody(alertStatus, /\.current\s*\{(?<body>[^}]*)\}/),
      ruleBody(alertDeletion, /\.prepareFailure\s*\{(?<body>[^}]*)\}/),
      ruleBody(conversationNotices, /\.failure\s*\{(?<body>[^}]*)\}/),
      ruleBody(suspectNotice, /\.notice\s*\{(?<body>[^}]*)\}/),
      ruleBody(guideInstructions, /\.traffic\s*\{(?<body>[^}]*)\}/),
      ruleBody(changeSummary, /\.impact\s*\{(?<body>[^}]*)\}/)
    ];
    for (const message of messages) {
      expect(message).not.toMatch(/border-(?:left|inline-start)\s*:|box-shadow:\s*inset\s+\d+px\s+0/);
    }
  });

  it('uses spacing instead of horizontal rules around shared page regions', () => {
    expect(ruleBody(operationalPageStyles, /\.formActions\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
    expect(ruleBody(operationalPageStyles, /\.sectionHeader\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
  });

  it('does not frame settings forms or table wrappers with decorative rules', () => {
    expect(ruleBody(objectStoreStyles, /\.workspace\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
    expect(ruleBody(objectStoreStyles, /\.actions\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
    expect(objectStoreStyles).not.toMatch(/\.field\s*\+\s*\.field\s*\{[^}]*border-top:/s);
    expect(ruleBody(formStyles, /\.form\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
    expect(formStyles).not.toMatch(/\.field\s*\+\s*\.field\s*\{[^}]*border-top:/s);
    expect(ruleBody(messageServerStyles, /\.channels\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
    expect(ruleBody(tokenStyles, /\.table\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
  });

  it('keeps toolbars, summaries, and workflow navigation visually open', () => {
    expect(ruleBody(monitorListStyles, /\.bulk\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
    expect(ruleBody(monitorWorkbenchStyles, /\.metricToolbarPrimary[^{]*\{(?<body>[^}]*)\}/)).not.toMatch(
      horizontalBorder
    );
    expect(ruleBody(notificationWorkspaceStyles, /\.workspace\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
    expect(ruleBody(statusManagementStyles, /\.section\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
  });

  it('does not use horizontal rules as form action or disclosure decoration', () => {
    expect(ruleBody(alertRuleEditorStyles, /\.actions\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
    expect(ruleBody(noticeRuleEditorStyles, /\.advanced\s*\{(?<body>[^}]*)\}/)).not.toMatch(horizontalBorder);
  });
});
