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

import { CodeOutlined } from '@ant-design/icons';
import { Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { normalizeDeliveryUrl } from '@/shared/service-catalog/delivery-url';
import { deliveryLinks } from '../model/delivery-links';
import type { DeliverySettings } from '../model/delivery-settings';
import type { Release } from '../model/service-changes';
import type { releaseSource } from '../model/release-investigation';
import { Outbound } from './change-release';
import styles from './change-summary.module.css';

type Source = ReturnType<typeof releaseSource>;
type Props = {
  selected: Release | undefined;
  settings: DeliverySettings | undefined;
  diffUrl?: string | undefined;
  loadingSettings?: boolean | undefined;
  source: Source;
};

export function SourceLinks({ selected, settings, source, diffUrl, loadingSettings }: Props) {
  const { t } = useTranslation();
  const event = selected?.event;
  const code = source.code;
  const links = deliveryLinks(code, settings);
  const request = deliveryLinks(event, settings).request;
  const locations = settings?.locations ?? [];
  return (
    <div>
      <RepositoryNames event={code} {...{ links, locations, loadingSettings }} />
      <div className={styles.values}>
        {code?.commitSha && <CommitLink sha={code.commitSha} url={links.commit} />}
        {event?.pullRequest && (
          <Outbound url={request}>{t('services.changes.reviewNumber', { number: event.pullRequest })}</Outbound>
        )}
        {selected?.status === 'SUCCESS' && diffUrl && (
          <Outbound url={diffUrl}>{t('serviceMap.context.viewGitDiff')}</Outbound>
        )}
      </div>
    </div>
  );
}

function CommitLink({ sha, url }: { sha: string; url: string | undefined }) {
  const { t } = useTranslation();
  return (
    <span className={styles.hash}>
      <Outbound url={url}>
        <code title={sha}>{sha.slice(0, 8)}</code>
      </Outbound>
      <Typography.Text
        copyable={{ text: sha, tooltips: [t('services.changes.copyCommit'), t('services.changes.copied')] }}
      />
    </span>
  );
}

function RepositoryNames({
  event,
  links,
  locations,
  loadingSettings
}: {
  loadingSettings: boolean | undefined;
  event: Source['code'];
  links: ReturnType<typeof deliveryLinks>;
  locations: DeliverySettings['locations'];
}) {
  const { t } = useTranslation();
  const repository = event?.repositoryUrl;
  return (
    <>
      <span className={styles.label}>
        <CodeOutlined aria-hidden />{' '}
        {t(!repository && locations.length ? 'services.changes.registeredRepositories' : 'services.changes.repository')}
      </span>
      <div className={styles.values}>
        {repository ? (
          <Outbound url={links.repository}>{repository.replace(/^https:\/\//u, '')}</Outbound>
        ) : (
          locations.map(location => (
            <Outbound key={location.id} url={normalizeDeliveryUrl(location.repositoryUrl, location.provider)}>
              {location.repositoryUrl.replace(/^https:\/\//u, '')}
            </Outbound>
          ))
        )}
        {!repository && !locations.length && '—'}
        {repository && !links.repository && !loadingSettings && <small>{t('services.changes.unconfirmed')}</small>}
      </div>
    </>
  );
}
