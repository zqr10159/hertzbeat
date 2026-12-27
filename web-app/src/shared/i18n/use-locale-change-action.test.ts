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

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useLocaleChangeAction } from './use-locale-change-action';

const runtime = vi.hoisted(() => ({
  changeLocale: vi.fn<(locale: string, options?: { signal?: AbortSignal }) => Promise<boolean>>(),
  persistPreferences: vi.fn(),
  readLocale: vi.fn()
}));

vi.mock('@/core/i18n/i18n', () => ({
  loadLocale: runtime.changeLocale,
  resolveLocale: () => 'en-US'
}));
vi.mock('@/core/runtime-preferences', () => ({
  persistSystemPreferences: runtime.persistPreferences,
  readRuntimeLocale: runtime.readLocale
}));

describe('useLocaleChangeAction', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    runtime.readLocale.mockReturnValue('en-US');
    runtime.changeLocale.mockResolvedValue(true);
  });

  it('loads and persists the selected locale with the current theme', async () => {
    const { result } = renderHook(() => useLocaleChangeAction('en-US', 'dark'));

    await expect(result.current('ja-JP')).resolves.toBe(true);
    expect(runtime.changeLocale).toHaveBeenCalledWith('ja-JP', { signal: expect.any(AbortSignal) });
    expect(runtime.persistPreferences).toHaveBeenCalledWith({ locale: 'ja-JP', theme: 'dark' });
  });

  it('publishes and persists only the latest rapid locale selection', async () => {
    let storedLocale = 'en-US';
    let publishedLocale = 'en-US';
    const older = deferred<void>();
    runtime.readLocale.mockImplementation(() => storedLocale);
    runtime.persistPreferences.mockImplementation(({ locale }: { locale: string }) => {
      storedLocale = locale;
    });
    runtime.changeLocale
      .mockImplementationOnce(async (locale: string, options?: { signal?: AbortSignal }) => {
        await older.promise;
        if (options?.signal?.aborted) return false;
        publishedLocale = locale;
        return true;
      })
      .mockImplementationOnce((locale: string, options?: { signal?: AbortSignal }) => {
        if (options?.signal?.aborted) return Promise.resolve(false);
        publishedLocale = locale;
        return Promise.resolve(true);
      });
    const { result } = renderHook(() => useLocaleChangeAction('en-US', 'dark'));

    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = result.current();
      second = result.current();
    });

    await expect(second).resolves.toBe(true);
    expect(publishedLocale).toBe('zh-TW');
    expect(storedLocale).toBe('zh-TW');
    expect(runtime.persistPreferences).toHaveBeenCalledTimes(1);

    older.resolve();
    await expect(first).resolves.toBe(false);
    expect(publishedLocale).toBe('zh-TW');
    expect(storedLocale).toBe('zh-TW');
    expect(runtime.persistPreferences).toHaveBeenCalledTimes(1);
  });

  it('does not publish or persist a locale after the hook unmounts', async () => {
    const pending = deferred<void>();
    let published = false;
    runtime.changeLocale.mockImplementationOnce(async (_locale: string, options?: { signal?: AbortSignal }) => {
      await pending.promise;
      if (options?.signal?.aborted) return false;
      published = true;
      return true;
    });
    const { result, unmount } = renderHook(() => useLocaleChangeAction('en-US', 'dark'));

    const command = result.current();
    unmount();
    pending.resolve();

    await expect(command).resolves.toBe(false);
    expect(published).toBe(false);
    expect(runtime.persistPreferences).not.toHaveBeenCalled();
  });

  it('ignores an older locale failure after a newer selection succeeds', async () => {
    const older = deferred<void>();
    runtime.changeLocale
      .mockImplementationOnce(async () => {
        await older.promise;
        throw new Error('stale locale failure');
      })
      .mockResolvedValueOnce(true);
    const { result } = renderHook(() => useLocaleChangeAction('en-US', 'dark'));

    const first = result.current();
    const second = result.current();
    await expect(second).resolves.toBe(true);
    older.resolve();

    await expect(first).resolves.toBe(false);
    expect(runtime.persistPreferences).toHaveBeenCalledTimes(1);
    expect(runtime.persistPreferences).toHaveBeenLastCalledWith({ locale: 'zh-TW', theme: 'dark' });
  });

  it('does not persist a current locale failure and retries the same selection', async () => {
    runtime.changeLocale.mockRejectedValueOnce(new Error('current locale failure')).mockResolvedValueOnce(true);
    const { result } = renderHook(() => useLocaleChangeAction('en-US', 'dark'));

    await expect(result.current()).resolves.toBe(false);
    expect(runtime.persistPreferences).not.toHaveBeenCalled();

    await expect(result.current()).resolves.toBe(true);
    expect(runtime.changeLocale).toHaveBeenNthCalledWith(2, 'zh-CN', { signal: expect.any(AbortSignal) });
    expect(runtime.persistPreferences).toHaveBeenCalledOnce();
    expect(runtime.persistPreferences).toHaveBeenCalledWith({ locale: 'zh-CN', theme: 'dark' });
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(fulfill => {
    resolve = fulfill;
  });
  return { promise, resolve };
}
