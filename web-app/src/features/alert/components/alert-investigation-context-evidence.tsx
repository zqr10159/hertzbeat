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

import { useTranslation } from 'react-i18next';

import { InvestigationBlockState, InvestigationSection } from '@/features/explore';
import { formatShortLocalTime } from '@/shared/time';

import type { AlertInvestigationViewState } from '../model/alert-investigation-contract';
import { SignalBlockState } from './alert-investigation-signal-runtime';
import styles from './alert-investigation-view.module.css';

type ReadyState = Extract<AlertInvestigationViewState, { kind: 'ready' }>;

export function AlertTopologySection({ state, onOpen }: { state: ReadyState; onOpen?: (() => void) | undefined }) {
  const { t } = useTranslation();
  const { topology } = state.snapshot;
  return (
    <InvestigationSection
      title={t('alertInvestigation.sections.topology')}
      action={topology.state === 'ready' ? onOpen : undefined}
      actionLabel={t('alertInvestigation.actions.openTopology')}
      evidenceCurrent
    >
      {topology.state === 'ready' ? (
        <div className={styles.tableScroll}>
          <table className={styles.evidenceTable}>
            <thead>
              <tr>
                {['source', 'target', 'relation', 'confidence', 'requests', 'errors'].map(column => (
                  <th key={column}>{t(`alertInvestigation.topology.${column}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {topology.edges.map(edge => (
                <tr
                  key={`${edge.sourceType}:${edge.sourceId}:${edge.targetType}:${edge.targetId}:${edge.relationType}`}
                >
                  <td>{`${edge.sourceType}:${edge.sourceId}`}</td>
                  <td>{`${edge.targetType}:${edge.targetId}`}</td>
                  <td>{edge.relationType}</td>
                  <td>{new Intl.NumberFormat(undefined, { style: 'percent' }).format(edge.confidence)}</td>
                  <td>{edge.requestCount.toLocaleString()}</td>
                  <td>{edge.errorCount.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : topology.state === 'unavailable' && topology.reason === 'identity_unavailable' ? (
        <InvestigationBlockState state="unavailable" message={t('alertInvestigation.states.noTopologyIdentity')} />
      ) : (
        <SignalBlockState state={topology.state} />
      )}
    </InvestigationSection>
  );
}

export function AlertCollectionSection({ state }: { state: ReadyState }) {
  const { t } = useTranslation();
  const { event, atAlert } = state.snapshot.collection;
  const timeZone = state.route.window.timeZone;
  return (
    <InvestigationSection title={t('alertInvestigation.sections.collection')} evidenceCurrent>
      {event ? (
        <div className={styles.readings}>
          {atAlert && (
            <CollectionFacts label={t('alertInvestigation.focus.atAlert')} event={atAlert} timeZone={timeZone} />
          )}
          {atAlert?.observedAt !== event.observedAt && (
            <CollectionFacts label={t('alertInvestigation.focus.last')} event={event} timeZone={timeZone} />
          )}
        </div>
      ) : (
        <SignalBlockState state={state.snapshot.collection.state} />
      )}
    </InvestigationSection>
  );
}

function CollectionFacts({
  event,
  label,
  timeZone
}: {
  event: NonNullable<ReadyState['snapshot']['collection']['event']>;
  label: string;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const field = (name: string, value: string | null) => (
    <>
      <dt>{t('alertInvestigation.collection.' + name)}</dt>
      <dd>{value ?? t('alertInvestigation.collection.notRecorded')}</dd>
    </>
  );
  return (
    <div>
      <h3>{label}</h3>
      <dl className={styles.facts}>
        {field('lastCollection', formatShortLocalTime(event.observedAt, { timeZone, date: true, milliseconds: true }))}
        {field('outcome', event.outcome)}
        {field('duration', event.durationMillis < 0 ? null : event.durationMillis + ' ms')}
        {field('target', event.target)}
        {field('collector', event.collectorId)}
        {field('metricSet', event.metricSet)}
        {event.outcome === 'FAILURE' && (
          <>
            {field('failureClass', event.failureClass)}
            {field('phase', event.phase)}
          </>
        )}
      </dl>
    </div>
  );
}
