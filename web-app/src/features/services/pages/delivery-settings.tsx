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

import { Alert, Button, Drawer } from 'antd';
import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { DeliveryEventExample, DeliverySettingsContext } from '../components/delivery-settings-context';
import { DeliverySettingsEditor } from '../components/delivery-settings-editor';
import { DeliverySettingsLinks } from '../components/delivery-settings-links';
import type { DeliveryReview } from '../model/delivery-settings';
import { useDeliverySettingsDrawer } from '../controller/use-delivery-settings';
import styles from '../components/delivery-settings.module.css';

type SettingsProps = ComponentProps<typeof DeliverySettingsContext> & {
  workspaceId: string;
  selectedEvent?: DeliveryReview | undefined;
};

export function DeliverySettingsAction(props: SettingsProps) {
  const { workspaceId, entityId, serviceName, serviceNamespace, environment } = props;
  const scope = JSON.stringify([
    workspaceId,
    entityId,
    serviceName,
    serviceNamespace,
    environment,
    props.selectedEvent
  ]);
  return <ScopedSettings key={scope} {...props} />;
}

function ScopedSettings(props: SettingsProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <>
      <Button ref={trigger} onClick={() => setOpen(true)}>
        {t('services.deliverySettings.action')}
      </Button>
      {open && <SettingsDrawer {...props} close={close} />}
    </>
  );
}

function SettingsDrawer({ close, ...scope }: SettingsProps & { close: () => void }) {
  const { t } = useTranslation();
  const state = useDeliverySettingsDrawer(scope);
  return (
    <Drawer
      open
      width="min(560px, 100vw)"
      title={t('services.deliverySettings.action')}
      onClose={close}
      closable={!state.busy}
      keyboard={!state.editor}
      maskClosable={!state.editor}
    >
      <div className={styles.body}>
        <DeliverySettingsContext {...scope} />
        <SettingsBody state={state} selectedEvent={scope.selectedEvent} />
        <DeliveryEventExample example={state.example} />
      </div>
    </Drawer>
  );
}

function focusSaved(result: HTMLSpanElement | null) {
  if (document.activeElement === document.body) result?.focus({ preventScroll: true });
}

function SettingsBody({
  state,
  selectedEvent
}: {
  state: ReturnType<typeof useDeliverySettingsDrawer>;
  selectedEvent: DeliveryReview | undefined;
}) {
  const { t } = useTranslation();
  const { read, editor, start, retry, saved } = state;
  const trigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (editor) return;
    if (!saved) trigger.current?.focus();
    trigger.current = null;
  }, [editor, saved]);
  if (read.isError && !read.isFetching) {
    return (
      <Alert
        type="error"
        showIcon
        message={t(state.readFailure)}
        action={
          <Button size="small" onClick={retry}>
            {t('common.retry')}
          </Button>
        }
      />
    );
  }
  if (!read.data || (read.isFetching && !state.busy)) {
    return <p role="status">{t('services.deliverySettings.loading')}</p>;
  }
  return (
    <>
      {saved && (
        <Alert
          showIcon
          type="success"
          message={
            <span ref={focusSaved} tabIndex={-1}>
              {t('services.deliverySettings.saved')}
            </span>
          }
        />
      )}
      <div
        className={styles.links}
        hidden={Boolean(editor)}
        onClickCapture={event => {
          if (event.target instanceof Element) trigger.current = event.target.closest('button');
        }}
      >
        <DeliverySettingsLinks settings={read.data} start={start} selectedEvent={selectedEvent} />
      </div>
      {editor && <DeliverySettingsEditor {...editor} settings={read.data} />}
    </>
  );
}
