'use client';

import { ArrowDownLeft, ArrowUpRight, CalendarPlus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import type { ContactChat } from '@/lib/contacts/contact-list';
import { shortAge } from '@/lib/inbox/row-status';
import { formatDue, taskGroup } from '@/lib/tasks/tasks';
import { cn } from '@/lib/utils';

/** One colour for everything that needs someone to act. */
const ACT = 'font-semibold text-orange-400';
const DAY_MS = 86_400_000;

/** "Dec 21", with the year when it is not this one. */
function shortDate(at: string, now: number, locale: string): string {
  const date = new Date(at);
  return date.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }),
  });
}

export function AddedCell({ at, now }: { at: string; now: number }) {
  const locale = useLocale();
  const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  // Rounded: a day is an hour longer or shorter when the clocks change.
  const daysAgo = Math.round((midnight(now) - midnight(Date.parse(at))) / DAY_MS);
  return (
    <time
      dateTime={at}
      title={new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
      className="inline-block whitespace-nowrap first-letter:uppercase"
    >
      {daysAgo === 0 || daysAgo === 1
        ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-daysAgo, 'day')
        : shortDate(at, now, locale)}
    </time>
  );
}

/** Who spoke last and when, and how much of the 24 hours for free messages is left. */
export function LastCell({ chat, now }: { chat: ContactChat; now: number }) {
  const t = useTranslations('Contacts.page.last');
  const locale = useLocale();
  if (!chat.last_at) return null;
  const Arrow = chat.last_from === 'customer' ? ArrowDownLeft : ArrowUpRight;
  const label = t(chat.waiting ? 'waiting' : chat.last_from === 'customer' ? 'customer' : 'us');
  const left = chat.window_ends_at ? Date.parse(chat.window_ends_at) - now : 0;
  const hours = Math.ceil(left / 3_600_000);
  return (
    <span className="inline-flex items-center gap-3">
      <span
        title={label}
        className={cn('inline-flex min-w-11 items-center gap-1 tabular-nums', chat.waiting && ACT)}
      >
        <Arrow role="img" aria-label={label} className="size-3.5 shrink-0" />
        {shortAge(chat.last_at, now, locale)}
      </span>
      {left > 0 ? (
        <svg
          viewBox="0 0 16 16"
          role="img"
          aria-label={t('window', { hours })}
          className="size-3.5 shrink-0 -rotate-90 fill-none stroke-2"
        >
          <title>{t('window', { hours })}</title>
          <circle cx="8" cy="8" r="6" className="stroke-border" />
          <circle cx="8" cy="8" r="6" pathLength={1} strokeDasharray={`${left / DAY_MS} 1`} className="stroke-current" />
        </svg>
      ) : null}
    </span>
  );
}

export function TaskCell({ dueAt, now, onAdd }: { dueAt: string | null; now: number; onAdd?: () => void }) {
  const t = useTranslations('Contacts.page');
  const locale = useLocale();
  if (dueAt) {
    return (
      <span
        title={formatDue(dueAt, locale)}
        className={cn('whitespace-nowrap', taskGroup(dueAt, new Date(now)) === 'overdue' && ACT)}
      >
        {shortDate(dueAt, now, locale)}
      </span>
    );
  }
  if (!onAdd) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        // The row itself opens the contact.
        e.stopPropagation();
        onAdd();
      }}
      aria-label={t('addTask')}
      title={t('addTask')}
      className="-m-1.5 inline-flex rounded-md p-1.5 hover:bg-muted hover:text-foreground"
    >
      <CalendarPlus className="size-4" />
    </button>
  );
}
