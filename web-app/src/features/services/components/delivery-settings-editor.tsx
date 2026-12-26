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

import { Alert, Button, Input, Radio } from 'antd';
import { useTranslation } from 'react-i18next';
import { deliveryUrlLength, repositoryProviders } from '@/shared/service-catalog/delivery-url';
import { providerLabels, type DeliveryEdit, type DeliverySettings } from '../model/delivery-settings';
import styles from './delivery-settings.module.css';

type EditorProps = {
  settings: DeliverySettings;
  edit: DeliveryEdit;
  busy: boolean;
  stale: boolean;
  problem: string | undefined;
  change: (edit: DeliveryEdit) => void;
  cancel: () => void;
  submit: () => void;
  reload: () => void;
};

function focusEditor(form: HTMLFormElement | null) {
  const first =
    form?.querySelector<HTMLInputElement>('input:checked') ?? form?.querySelector<HTMLElement>('input, button');
  first?.focus();
}

export function DeliverySettingsEditor(props: EditorProps) {
  const { t } = useTranslation();
  const { edit, busy, stale, problem, reload, cancel, submit } = props;
  const removing = edit.kind === 'removeLocation' || edit.kind === 'removePipeline';
  return (
    <form
      ref={focusEditor}
      className={styles.section}
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      <EditorFields {...props} />
      {stale ? (
        <Alert type="warning" showIcon message={t('services.deliverySettings.stale')} />
      ) : (
        problem && <Alert type="error" showIcon message={t('services.deliverySettings.' + problem)} />
      )}
      <div className={styles.actions}>
        {stale ? (
          <Button onClick={reload}>{t('services.deliverySettings.reload')}</Button>
        ) : (
          <>
            <Button disabled={busy} onClick={cancel}>
              {t('common.cancel')}
            </Button>
            <Button type="primary" htmlType="submit" danger={removing} loading={busy}>
              {t(removing ? 'common.confirm' : 'common.save')}
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

function EditorFields({ settings, edit, busy, stale, change }: EditorProps) {
  const { t } = useTranslation();
  const disabled = busy || stale;
  if (edit.kind === 'repository') return <RepositoryFields edit={edit} disabled={disabled} change={change} />;
  if (edit.kind === 'pipeline') {
    return (
      <>
        <h3>
          {t(edit.originalId ? 'services.deliverySettings.editPipeline' : 'services.deliverySettings.addPipeline')}
        </h3>
        <label className={styles.field}>
          <span>{t('services.deliverySettings.pipelineId')}</span>
          <Input
            value={edit.id}
            disabled={disabled}
            autoComplete="off"
            onChange={event => change({ ...edit, id: event.target.value })}
          />
        </label>
        <label className={styles.field}>
          <span>{t('services.deliverySettings.baseUrl')}</span>
          <Input
            value={edit.url}
            disabled={disabled}
            autoComplete="off"
            maxLength={deliveryUrlLength}
            placeholder="https://ci.example.org/team/release"
            onChange={event => change({ ...edit, url: event.target.value })}
          />
        </label>
        <p className={styles.hint}>{t('services.deliverySettings.pipelineHelp')}</p>
      </>
    );
  }
  const repository = edit.kind === 'removeLocation';
  return (
    <>
      <h3>
        {t(repository ? 'services.deliverySettings.removeRepository' : 'services.deliverySettings.removePipeline')}
      </h3>
      <strong>{repository ? settings.locations.find(row => row.id === edit.id)?.repositoryUrl : edit.id}</strong>
      <p className={styles.hint}>{t('services.deliverySettings.removeHelp')}</p>
    </>
  );
}

function RepositoryFields({
  edit,
  change,
  disabled
}: {
  edit: Extract<DeliveryEdit, { kind: 'repository' }>;
  change: EditorProps['change'];
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <h3>{t(edit.id ? 'services.deliverySettings.editRepository' : 'services.deliverySettings.addRepository')}</h3>
      <Radio.Group aria-label={t('services.deliverySettings.provider')} value={edit.provider} disabled={disabled}>
        {repositoryProviders.map(provider => (
          <Radio key={provider} value={provider} onChange={() => change({ ...edit, provider })}>
            {provider === 'git' ? t('services.deliverySettings.otherGit') : providerLabels[provider]}
          </Radio>
        ))}
      </Radio.Group>
      {edit.provider === 'git' && <p className={styles.hint}>{t('services.deliverySettings.otherGitHelp')}</p>}
      <label className={styles.field}>
        <span>{t('services.deliverySettings.repositoryUrl')}</span>
        <Input
          value={edit.repositoryUrl}
          disabled={disabled}
          autoComplete="off"
          maxLength={deliveryUrlLength}
          placeholder="https://code.example.org/team/app"
          onChange={event => change({ ...edit, repositoryUrl: event.target.value })}
        />
      </label>
      <label className={styles.field}>
        <span>{t('services.deliverySettings.paths')}</span>
        <Input.TextArea
          disabled={disabled}
          value={edit.paths}
          rows={3}
          placeholder="services/checkout/**"
          onChange={event => change({ ...edit, paths: event.target.value })}
        />
      </label>
      <p className={styles.hint}>{t('services.deliverySettings.pathsHelp')}</p>
    </>
  );
}
