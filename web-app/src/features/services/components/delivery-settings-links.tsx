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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { deliveryLimit, type DeliveryEdit, type DeliverySettings } from '../model/delivery-settings';
import styles from './delivery-settings.module.css';

type LinksProps = { settings: DeliverySettings; start: (edit: DeliveryEdit) => void };

export function DeliverySettingsLinks(props: LinksProps) {
  const { t } = useTranslation();
  const { settings, start } = props;
  return (
    <>
      <section className={styles.section}>
        <div className={styles.heading}>
          <h3>{t('services.deliverySettings.repositories')}</h3>
          <Button
            size="small"
            disabled={settings.locations.length >= deliveryLimit}
            onClick={() => start({ kind: 'repository', provider: 'github', repositoryUrl: '', paths: '' })}
          >
            {t('services.deliverySettings.addRepository')}
          </Button>
        </div>
        <RepositoryList {...props} />
      </section>
      <section className={styles.section}>
        <div className={styles.heading}>
          <h3>{t('services.deliverySettings.pipelines')}</h3>
          <Button
            size="small"
            disabled={settings.pipelines.length >= deliveryLimit}
            onClick={() => start({ kind: 'pipeline', id: '', url: '' })}
          >
            {t('services.deliverySettings.addPipeline')}
          </Button>
        </div>
        <PipelineList {...props} />
      </section>
      <Suggestions {...props} />
    </>
  );
}

function RepositoryList({ settings, start }: LinksProps) {
  const { t } = useTranslation();
  if (!settings.locations.length) return <p className={styles.hint}>{t('services.deliverySettings.noRepositories')}</p>;
  return (
    <ul className={styles.list}>
      {settings.locations.map(row => (
        <li key={row.id}>
          <div className={styles.value}>
            <strong>{row.provider === 'github' ? 'GitHub' : 'GitLab'}</strong>
            <span>{row.repositoryUrl}</span>
            <span className={styles.hint}>
              {row.paths.join(' · ') || t('services.deliverySettings.wholeRepository')}
            </span>
          </div>
          <RowActions
            edit={() => start({ kind: 'repository', ...row, paths: row.paths.join('\n') })}
            remove={() => start({ kind: 'removeLocation', id: row.id })}
          />
        </li>
      ))}
    </ul>
  );
}

function PipelineList({ settings, start }: LinksProps) {
  const { t } = useTranslation();
  if (!settings.pipelines.length) return <p className={styles.hint}>{t('services.deliverySettings.noPipelines')}</p>;
  return (
    <ul className={styles.list}>
      {settings.pipelines.map(row => (
        <li key={row.id}>
          <div className={styles.value}>
            <strong>{row.id}</strong>
            <span>{row.url}</span>
          </div>
          <RowActions
            edit={() => start({ kind: 'pipeline', ...row, originalId: row.id })}
            remove={() => start({ kind: 'removePipeline', id: row.id })}
          />
        </li>
      ))}
    </ul>
  );
}

function RowActions({ edit, remove }: { edit: () => void; remove: () => void }) {
  const { t } = useTranslation();
  return (
    <div className={styles.actions}>
      <Button size="small" type="text" onClick={edit}>
        {t('common.edit')}
      </Button>
      <Button size="small" type="text" danger onClick={remove}>
        {t('services.deliverySettings.remove')}
      </Button>
    </div>
  );
}

function Suggestions({ settings, start }: LinksProps) {
  const { t } = useTranslation();
  const suggestions = settings.suggestions.filter(
    item => !settings.locations.some(row => row.repositoryUrl === item.repositoryUrl)
  );
  const ids = settings.fingerprints.filter(id => !settings.pipelines.some(row => row.id === id));
  if (!suggestions.length && !ids.length) return null;
  return (
    <section className={styles.section}>
      <h3>{t('services.deliverySettings.suggestions')}</h3>
      <p className={styles.hint}>{t('services.deliverySettings.untrusted')}</p>
      <ul className={styles.list}>
        {suggestions.map(row => (
          <li key={JSON.stringify(row)}>
            <div className={styles.value}>
              <span>{row.repositoryUrl}</span>
              {row.paths.length > 0 && <span className={styles.hint}>{row.paths.join(' · ')}</span>}
            </div>
            <Button
              size="small"
              disabled={settings.locations.length >= deliveryLimit}
              onClick={() =>
                start({
                  kind: 'repository',
                  provider: row.repositoryUrl.startsWith('https://gitlab.com/') ? 'gitlab' : 'github',
                  repositoryUrl: row.repositoryUrl,
                  paths: row.paths.join('\n')
                })
              }
            >
              {t('services.deliverySettings.review')}
            </Button>
          </li>
        ))}
        {ids.map(id => (
          <li key={id}>
            <div className={styles.value}>
              <span className={styles.hint}>{t('services.deliverySettings.pipelineId')}</span>
              <span>{id}</span>
            </div>
            <Button
              size="small"
              disabled={settings.pipelines.length >= deliveryLimit}
              onClick={() => start({ kind: 'pipeline', id, url: '' })}
            >
              {t('services.deliverySettings.reviewPipeline')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
