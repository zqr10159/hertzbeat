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

import { Select } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { resolveLocale, type SupportedLocale } from '@/core/i18n/locale';
import { useLocaleChangeAction } from '@/shared/i18n/use-locale-change-action';

import { localeToRuntime, systemLocales } from '../model/system-config-model';
import styles from './system-config-editor.module.css';

export function InterfaceLanguage() {
  const { t, i18n } = useTranslation();
  const id = useId();
  const change = useLocaleChangeAction(i18n.resolvedLanguage);
  const [state, setState] = useState<'ready' | 'loading' | 'error'>('ready');

  const select = async (locale: SupportedLocale) => {
    setState('loading');
    setState((await change(locale)) ? 'ready' : 'error');
  };

  return (
    <div className={styles.interfaceLanguage}>
      <div>
        <label htmlFor={id}>{t('systemConfig.interfaceLanguage.label')}</label>
        <div id={id + '-help'}>{t('systemConfig.interfaceLanguage.help')}</div>
        {state === 'error' && <div role="alert">{t('systemConfig.interfaceLanguage.failed')}</div>}
      </div>
      <Select<SupportedLocale>
        id={id}
        aria-describedby={id + '-help'}
        value={resolveLocale(i18n.resolvedLanguage)}
        loading={state === 'loading'}
        disabled={state === 'loading'}
        options={systemLocales.map(key => ({ value: localeToRuntime(key), label: t(`systemConfig.locale.${key}`) }))}
        onChange={locale => void select(locale)}
      />
    </div>
  );
}
