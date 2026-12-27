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

import {
  FullscreenExitOutlined,
  FullscreenOutlined,
  MoonOutlined,
  RobotOutlined,
  SunOutlined
} from '@ant-design/icons';
import { Switch, Tooltip } from 'antd';
import type { TFunction } from 'i18next';

import type { RuntimeTheme } from '@/core/runtime-preferences';
import type { ShellAlertNotificationState } from '@/features/alert/shell';

import styles from './hertzbeat-shell.module.css';
import { ShellAccountMenu } from './shell-account-menu';
import { ShellAlertNotifications } from './shell-alert-notifications';
import { ShellHeaderAction } from './shell-header-action';
import type { ShellFullscreenState } from './use-shell-fullscreen-action';

type ShellHeaderActionsProps = {
  accountName: string;
  alertNotifications: ShellAlertNotificationState;
  fullscreen: ShellFullscreenState;
  loggingOut: boolean;
  investigation?: { label: string; onOpen: () => void } | undefined;
  t: TFunction;
  theme: RuntimeTheme;
  onOpenAlerts: () => void;
  onThemeChange: (dark: boolean) => void;
  onToggleFullscreen: () => void;
  onOpenSettings: () => void;
  onLock: () => void;
  onLogout: () => void;
};

export function ShellHeaderActions({
  accountName,
  alertNotifications,
  fullscreen,
  loggingOut,
  investigation,
  t,
  theme,
  onOpenAlerts,
  onThemeChange,
  onToggleFullscreen,
  onOpenSettings,
  onLock,
  onLogout
}: ShellHeaderActionsProps) {
  return (
    <div className={styles.headerActions}>
      {investigation ? (
        <ShellHeaderAction label={investigation.label} icon={<RobotOutlined />} onClick={investigation.onOpen} />
      ) : null}
      <ShellAlertNotifications state={alertNotifications} t={t} onOpenAlerts={onOpenAlerts} />
      <ShellThemeSwitch theme={theme} t={t} onChange={onThemeChange} />
      {fullscreen.available ? (
        <ShellHeaderAction
          disabled={fullscreen.busy}
          label={t(fullscreen.active ? 'shell.actions.fullscreenExit' : 'shell.actions.fullscreenEnter')}
          icon={fullscreen.active ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
          onClick={onToggleFullscreen}
        />
      ) : null}
      <ShellAccountMenu
        accountName={accountName}
        loggingOut={loggingOut}
        t={t}
        onOpenSettings={onOpenSettings}
        onLock={onLock}
        onLogout={onLogout}
      />
    </div>
  );
}

export function ShellBrand({ theme }: { theme: RuntimeTheme }) {
  const source = theme === 'default' ? '/assets/hertzbeat-brand.svg' : '/assets/hertzbeat-brand-white.svg';
  return <img className={styles.brandLogo} src={source} alt="HertzBeat" width={144} height={36} />;
}

function ShellThemeSwitch({
  theme,
  t,
  onChange
}: {
  theme: RuntimeTheme;
  t: TFunction;
  onChange: (dark: boolean) => void;
}) {
  const dark = theme !== 'default';
  const label = t(dark ? 'shell.actions.useLightTheme' : 'shell.actions.useDarkTheme');
  return (
    <Tooltip title={label} trigger={['hover', 'focus']}>
      <Switch
        aria-label={label}
        checked={dark}
        checkedChildren={<MoonOutlined aria-hidden="true" />}
        className={styles.themeSwitch ?? ''}
        size="small"
        unCheckedChildren={<SunOutlined aria-hidden="true" />}
        onChange={checked => onChange(checked)}
      />
    </Tooltip>
  );
}
