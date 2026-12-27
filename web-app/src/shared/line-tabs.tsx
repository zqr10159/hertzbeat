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

import type { KeyboardEvent, ReactNode } from 'react';

type Props<T extends string> = {
  tabs: readonly T[];
  selected: T;
  onChange: (value: T) => void;
  label: string;
  panelId?: string | undefined;
  className?: string | undefined;
  children: (value: T) => ReactNode;
};

// Wrapped tabs keep their logical arrow-key order and share one panel with the active label.
export function LineTabs<T extends string>({
  tabs,
  selected,
  onChange,
  label,
  panelId,
  className,
  children
}: Props<T>) {
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = {
      Home: 0,
      End: tabs.length - 1,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const button = event.currentTarget.parentElement?.children[next];
    if (button instanceof HTMLButtonElement) button.focus();
    const value = tabs[next]!;
    if (value !== selected) onChange(value);
  }
  return (
    <div className={className} role="tablist" aria-label={label} data-hb-line-tabs="">
      {tabs.map((value, index) => (
        <button
          key={value}
          type="button"
          role="tab"
          id={panelId ? `${panelId}-${value}` : undefined}
          aria-controls={panelId}
          aria-selected={selected === value}
          tabIndex={selected === value ? 0 : -1}
          onClick={() => {
            if (value !== selected) onChange(value);
          }}
          onKeyDown={event => navigate(event, index)}
        >
          {children(value)}
        </button>
      ))}
    </div>
  );
}
