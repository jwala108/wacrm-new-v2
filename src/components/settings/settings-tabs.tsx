'use client';

import { useEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

/** The parts of one settings page, as a line of tabs. */
export function SettingsTabs<T extends string>({
  label,
  value,
  tabs,
  onPick,
}: {
  label: string;
  value: T;
  tabs: { value: T; label: string }[];
  onPick: (value: T) => void;
}) {
  // On a phone the open tab may lie outside the line.
  const open = useRef<HTMLButtonElement>(null);
  // Braces matter: Chrome 150+ returns a promise here, and React would call it as the cleanup.
  useEffect(() => {
    open.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [value]);

  return (
    <div role="tablist" aria-label={label} className="mb-6 flex gap-6 overflow-x-auto border-b border-border [scrollbar-width:none]">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          ref={tab.value === value ? open : undefined}
          type="button"
          role="tab"
          aria-selected={tab.value === value}
          onClick={() => onPick(tab.value)}
          className={cn(
            '-mb-px border-b-2 py-2.5 text-sm font-medium whitespace-nowrap',
            tab.value === value ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
