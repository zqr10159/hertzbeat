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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { type PropsWithChildren } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiMessageError, apiMessageDelete, apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { servicesQueryKeys } from '../controller/services-query-keys';
import { useDeliverySettings } from '../controller/use-delivery-settings';
import { DeliverySettingsAction } from './delivery-settings';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/core/http/api-message', async original => ({
  ...(await original<typeof import('@/core/http/api-message')>()),
  apiMessageGet: vi.fn(),
  apiMessagePut: vi.fn(),
  apiMessageDelete: vi.fn()
}));

const props = {
  workspaceId: 'shop',
  entityId: '42',
  serviceName: 'checkout',
  serviceNamespace: 'store',
  environment: 'prod',
  timeZone: 'UTC',
  monitors: [{ id: '98', name: 'API availability' }],
  lastEvent: { time: 1760000000000, source: 'shop-ci', status: 'SUCCESS' }
};
const location = { id: 'app', provider: 'github', repositoryUrl: 'https://github.com/team/app', paths: ['web'] };
const pipeline = { id: 'build', url: 'https://ci.example.org/team/build' };
const empty = { revision: '0'.repeat(64), locations: [], pipelines: [], suggestions: [], fingerprints: [] };
const confirmed = { ...empty, revision: 'a'.repeat(64), locations: [location], pipelines: [pipeline] };
const settingsKey = servicesQueryKeys.deliverySettings(props.workspaceId, props.entityId);
const prefix = 'services.deliverySettings.';
let client: QueryClient;

function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

function openDrawer() {
  const view = render(<DeliverySettingsAction {...props} />, { wrapper: Wrapper });
  fireEvent.click(button(prefix + 'action'));
  return view;
}

beforeEach(() => {
  vi.resetAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

it('skips unbound reads and keeps results scoped by workspace and entity', async () => {
  vi.mocked(apiMessageGet).mockResolvedValueOnce(confirmed).mockResolvedValueOnce(empty);
  const { result, rerender } = renderHook(
    ({ workspace, entity }: { workspace: string; entity: string | undefined }) =>
      useDeliverySettings(workspace, entity),
    { wrapper: Wrapper, initialProps: { workspace: 'shop', entity: undefined as string | undefined } }
  );
  expect(apiMessageGet).not.toHaveBeenCalled();
  rerender({ workspace: 'shop', entity: '42' });
  await waitFor(() => expect(result.current.data).toEqual(confirmed));
  rerender({ workspace: 'other', entity: '42' });
  expect(result.current.data).toBeUndefined();
  await waitFor(() => expect(result.current.data).toEqual(empty));
  expect(apiMessageGet).toHaveBeenCalledTimes(2);
});

it('hides a stale read while loading and after failure, then recovers without losing identity or monitor context', async () => {
  client.setQueryData(settingsKey, confirmed);
  vi.mocked(apiMessageGet).mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(empty);
  const view = openDrawer();
  expect(screen.getByRole('status')).toHaveTextContent(prefix + 'loading');
  expect(screen.queryByText(location.repositoryUrl)).toBeNull();
  await screen.findByText(prefix + 'readFailed');
  expect(screen.queryByText(location.repositoryUrl)).toBeNull();
  expect(screen.getByText('checkout')).toBeVisible();
  expect(screen.getByText('API availability')).toBeVisible();
  expect(screen.getByText('shop-ci')).toBeVisible();
  fireEvent.click(button('common.retry'));
  await screen.findByText(prefix + 'noRepositories');
  expect(screen.getByText(prefix + 'noPipelines')).toBeVisible();
  fireEvent.click(button(prefix + 'addRepository'));
  view.rerender(<DeliverySettingsAction {...props} environment="dev" />);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('offers the selected rollout for review but never guesses a private forge or grants automatic trust', async () => {
  const event = {
    ...props.lastEvent,
    version: '2.8.0',
    repositoryUrl: 'https://code.example.com/team/group/quotes',
    pipelineId: 'quote-api',
    runUrl: 'https://build.example.com/job/quote-api/23'
  };
  vi.mocked(apiMessageGet).mockResolvedValue(empty);
  render(<DeliverySettingsAction {...props} selectedEvent={event} />, { wrapper: Wrapper });
  fireEvent.click(button(prefix + 'action'));
  expect(await screen.findByText(event.repositoryUrl)).toBeVisible();
  expect(screen.getByText(event.runUrl)).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(button(prefix + 'review'));
  expect(screen.getByLabelText(prefix + 'repositoryUrl')).toHaveValue(event.repositoryUrl);
  expect(screen.getByRole('radio', { name: prefix + 'otherGit' })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: 'GitLab' }));
  expect(screen.getByRole('radio', { name: 'GitLab' })).toBeChecked();
  fireEvent.click(button('common.cancel'));
  fireEvent.click(button(prefix + 'reviewPipeline'));
  expect(screen.getByLabelText(prefix + 'pipelineId')).toHaveValue(event.pipelineId);
  expect(screen.getByLabelText(prefix + 'baseUrl')).toHaveValue('https://build.example.com/job/quote-api');
  expect(apiMessagePut).not.toHaveBeenCalled();
});

it('keeps keyboard focus on the editor and restores the launching action when canceled', async () => {
  vi.mocked(apiMessageGet).mockResolvedValue(confirmed);
  openDrawer();
  const addRepository = await screen.findByRole('button', { name: prefix + 'addRepository' });
  const addPipeline = button(prefix + 'addPipeline');
  for (const launch of [addRepository, addPipeline]) {
    launch.focus();
    fireEvent.click(launch);
    expect(launch).not.toBeVisible();
    const first =
      launch === addRepository
        ? screen.getByRole('radio', { name: prefix + 'otherGit' })
        : screen.getByLabelText(prefix + 'pipelineId');
    expect(first).toHaveFocus();
    button('common.cancel').focus();
    fireEvent.click(button('common.cancel'));
    expect(launch).toHaveFocus();
  }
  expect(apiMessagePut).not.toHaveBeenCalled();
});

it('reviews untrusted metadata without a link and promotes just the explicitly saved repository', async () => {
  const suggestion = { repositoryUrl: 'https://github.com/team/web', paths: ['web/**'] };
  const current = {
    ...empty,
    revision: 'b'.repeat(64),
    pipelines: [pipeline],
    suggestions: [suggestion],
    fingerprints: ['build-prod']
  };
  const saved = { ...confirmed, locations: [{ ...suggestion, id: 'repo-2', provider: 'github' }] };
  vi.mocked(apiMessageGet)
    .mockResolvedValueOnce(current)
    .mockResolvedValue({ ...current, fingerprints: ['updated-evidence'] });
  vi.mocked(apiMessagePut).mockResolvedValue(saved);
  openDrawer();
  await screen.findByText(suggestion.repositoryUrl);
  expect(screen.getByText('build-prod')).toBeInTheDocument();
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(button(prefix + 'review'));
  expect(screen.getByLabelText(prefix + 'repositoryUrl')).toHaveValue(suggestion.repositoryUrl);
  expect(screen.getByLabelText(prefix + 'paths')).toHaveValue('web/**');
  expect(apiMessagePut).not.toHaveBeenCalled();
  button('common.save').focus();
  fireEvent.click(button('common.save'));
  await waitFor(() => expect(client.getQueryData(settingsKey)).toEqual(saved));
  expect(await screen.findByText(prefix + 'saved')).toHaveFocus();
  expect(apiMessagePut).toHaveBeenCalledWith(
    '/api/entities/42/code-locations',
    { locations: [{ ...suggestion, provider: 'github' }], pipelines: [pipeline] },
    { headers: { 'If-Match': '"' + current.revision + '"' } }
  );
});

it('confirms a repository deletion, then removes a trusted pipeline with a scoped replacement', async () => {
  const pipelinesOnly = { ...empty, revision: 'b'.repeat(64), pipelines: [pipeline] };
  vi.mocked(apiMessageGet).mockResolvedValue(confirmed);
  vi.mocked(apiMessageDelete).mockResolvedValue(pipelinesOnly);
  vi.mocked(apiMessagePut).mockResolvedValue(empty);
  openDrawer();
  await screen.findByText(location.repositoryUrl);
  fireEvent.click(
    within(screen.getByText(location.repositoryUrl).closest('li')!).getByRole('button', { name: prefix + 'remove' })
  );
  expect(apiMessageDelete).not.toHaveBeenCalled();
  fireEvent.click(button('common.confirm'));
  await waitFor(() => expect(client.getQueryData(settingsKey)).toEqual(pipelinesOnly));
  vi.mocked(apiMessageGet).mockResolvedValue(pipelinesOnly);
  await screen.findByText(prefix + 'noRepositories');
  expect(apiMessageDelete).toHaveBeenCalledWith('/api/entities/42/code-locations/app', {
    headers: { 'If-Match': '"' + confirmed.revision + '"' }
  });
  fireEvent.click(button(prefix + 'remove'));
  fireEvent.click(button('common.confirm'));
  await waitFor(() => expect(client.getQueryData(settingsKey)).toEqual(empty));
  expect(apiMessagePut).toHaveBeenCalledWith(
    '/api/entities/42/code-locations',
    { locations: [], pipelines: [] },
    { headers: { 'If-Match': '"' + pipelinesOnly.revision + '"' } }
  );
});

it.each(['repository', 'pipeline'])('handles a conflicting %s removal after a successful safety read', async kind => {
  const repository = kind === 'repository';
  const mutation = repository ? apiMessageDelete : apiMessagePut;
  vi.mocked(apiMessageGet).mockResolvedValue(confirmed);
  vi.mocked(mutation).mockRejectedValue(new ApiMessageError('internal detail', { status: 412 }));
  openDrawer();
  const row = await screen.findByText(repository ? location.repositoryUrl : pipeline.url);
  fireEvent.click(within(row.closest('li')!).getByRole('button', { name: prefix + 'remove' }));
  fireEvent.click(button('common.confirm'));
  await screen.findByText(prefix + 'stale');
  expect(mutation).toHaveBeenCalledTimes(1);
  expect(vi.mocked(mutation).mock.calls[0]?.at(-1)).toEqual({
    headers: { 'If-Match': '"' + confirmed.revision + '"' }
  });
  expect(screen.queryByText('internal detail')).toBeNull();
  expect(screen.queryByRole('button', { name: 'common.confirm' })).toBeNull();
  expect(client.getQueryData(settingsKey)).toEqual(confirmed);
  vi.mocked(apiMessageGet).mockResolvedValue(empty);
  fireEvent.click(button(prefix + 'reload'));
  await screen.findByText(prefix + 'noRepositories');
  expect(client.getQueryData(settingsKey)).toEqual(empty);
  expect(mutation).toHaveBeenCalledTimes(1);
});

it('never substitutes a different scope revision even when the lists look identical', async () => {
  vi.mocked(apiMessageGet)
    .mockResolvedValueOnce(confirmed)
    .mockResolvedValue({ ...confirmed, revision: 'c'.repeat(64) });
  openDrawer();
  const row = await screen.findByText(location.repositoryUrl);
  fireEvent.click(within(row.closest('li')!).getByRole('button', { name: prefix + 'remove' }));
  fireEvent.click(button('common.confirm'));
  await screen.findByText(prefix + 'stale');
  expect(apiMessageDelete).not.toHaveBeenCalled();
});

it('blocks a stale full replacement and allows the operator to reload the newer settings', async () => {
  vi.mocked(apiMessageGet).mockResolvedValueOnce(empty).mockResolvedValue(confirmed);
  openDrawer();
  fireEvent.click(await screen.findByRole('button', { name: prefix + 'addPipeline' }));
  fireEvent.change(screen.getByLabelText(prefix + 'pipelineId'), { target: { value: 'publish' } });
  fireEvent.change(screen.getByLabelText(prefix + 'baseUrl'), { target: { value: 'https://ci.example.org/publish' } });
  fireEvent.click(button('common.save'));
  await screen.findByText(prefix + 'stale');
  expect(apiMessagePut).not.toHaveBeenCalled();
  fireEvent.click(button(prefix + 'reload'));
  await screen.findByText(location.repositoryUrl);
  expect(client.getQueryData(settingsKey)).toEqual(confirmed);
});

it('does not send the mutation after a scope change during the preflight read', async () => {
  let finish!: (value: typeof confirmed) => void;
  const pending = new Promise<typeof confirmed>(resolve => {
    finish = resolve;
  });
  vi.mocked(apiMessageGet).mockResolvedValueOnce(confirmed).mockReturnValueOnce(pending);
  const view = openDrawer();
  await screen.findByText(location.repositoryUrl);
  fireEvent.click(
    within(screen.getByText(location.repositoryUrl).closest('li')!).getByRole('button', { name: prefix + 'remove' })
  );
  fireEvent.click(button('common.confirm'));
  await waitFor(() => expect(apiMessageGet).toHaveBeenCalledTimes(2));
  view.rerender(<DeliverySettingsAction {...props} workspaceId="other" />);
  await act(async () => {
    finish(confirmed);
    await pending;
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(apiMessageDelete).not.toHaveBeenCalled();
});

it('does not recreate the old workspace cache when an in-flight write finishes after leaving', async () => {
  let finish!: (value: typeof empty) => void;
  const pending = new Promise<typeof empty>(resolve => {
    finish = resolve;
  });
  vi.mocked(apiMessageGet).mockResolvedValue({ ...empty, locations: [location] });
  vi.mocked(apiMessageDelete).mockReturnValueOnce(pending);
  const view = openDrawer();
  fireEvent.click(await screen.findByRole('button', { name: prefix + 'remove' }));
  fireEvent.click(button('common.confirm'));
  await waitFor(() => expect(apiMessageDelete).toHaveBeenCalledTimes(1));
  view.rerender(<DeliverySettingsAction {...props} workspaceId="other" />);
  client.removeQueries({ queryKey: settingsKey, exact: true });
  await act(async () => {
    finish(empty);
    await pending;
  });
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(client.getQueryData(settingsKey)).toBeUndefined();
});

it.each([
  [403, 'common.permission.roleRequiredTitle'],
  [404, 'services.state.missing']
] as const)('distinguishes status %i from empty settings', async (status, message) => {
  vi.mocked(apiMessageGet).mockRejectedValue(new ApiMessageError('internal detail', { status }));
  openDrawer();
  await screen.findByText(message);
  expect(screen.queryByText(prefix + 'noRepositories')).toBeNull();
  expect(screen.queryByText('internal detail')).toBeNull();
});

it('shows validation and save errors without discarding a pipeline edit, then publishes the confirmed result', async () => {
  const url = 'https://ci.example.org/team/new';
  const updated = { ...confirmed, revision: 'b'.repeat(64), pipelines: [{ ...pipeline, url }] };
  vi.mocked(apiMessageGet).mockResolvedValue(confirmed);
  vi.mocked(apiMessagePut).mockRejectedValueOnce(new Error('internal detail')).mockResolvedValueOnce(updated);
  openDrawer();
  const row = await screen.findByText(pipeline.url);
  fireEvent.click(within(row.closest('li')!).getByRole('button', { name: 'common.edit' }));
  fireEvent.change(screen.getByLabelText(prefix + 'baseUrl'), { target: { value: 'http://ci.example.org/wrong' } });
  fireEvent.click(button('common.save'));
  expect(screen.getByText(prefix + 'invalidUrl')).toBeVisible();
  expect(apiMessagePut).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(prefix + 'baseUrl'), { target: { value: url } });
  fireEvent.click(button('common.save'));
  await screen.findByText(prefix + 'saveFailed');
  expect(screen.queryByText('internal detail')).toBeNull();
  expect(screen.getByLabelText(prefix + 'baseUrl')).toHaveValue(url);
  fireEvent.click(button('common.save'));
  await screen.findByText(url);
  expect(client.getQueryData(settingsKey)).toEqual(updated);
});

it('retains an unsaved edit when the safety read fails and never retries writes automatically', async () => {
  vi.mocked(apiMessageGet)
    .mockResolvedValueOnce(confirmed)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(confirmed);
  openDrawer();
  const row = await screen.findByText(location.repositoryUrl);
  fireEvent.click(within(row.closest('li')!).getByRole('button', { name: 'common.edit' }));
  fireEvent.change(screen.getByLabelText(prefix + 'paths'), { target: { value: 'web/apps/**' } });
  fireEvent.click(button('common.save'));
  await screen.findByText(prefix + 'readFailed');
  fireEvent.click(button('common.retry'));
  expect(await screen.findByLabelText(prefix + 'paths')).toHaveValue('web/apps/**');
  expect(apiMessagePut).not.toHaveBeenCalled();
});

it('selects the example for manual copying when clipboard access is denied', async () => {
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }
  });
  vi.mocked(apiMessageGet).mockResolvedValue(empty);
  openDrawer();
  await screen.findByText(prefix + 'noRepositories');
  fireEvent.click(button(prefix + 'copy'));
  await screen.findByText(prefix + 'copyFailed');
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: prefix + 'example' });
  expect(field.value.slice(field.selectionStart, field.selectionEnd)).toContain('hertzbeat-delivery.sh send');
});

it('copies a generic CI example with no inline credentials or unrelated context', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  vi.mocked(apiMessageGet).mockResolvedValue(empty);
  openDrawer();
  await screen.findByText(prefix + 'noRepositories');
  fireEvent.click(button(prefix + 'copy'));
  await screen.findByText(prefix + 'copied');
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('hertzbeat-delivery.sh prepare'));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("HB_SERVICE_NAME='checkout'"));
  expect(writeText).toHaveBeenCalledWith(expect.not.stringContaining('API availability'));
});
