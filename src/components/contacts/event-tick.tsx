'use client';

import { Check, Clock, Minus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { GoogleIcon } from '@/components/contacts/lead-source-icon';
import { MetaIcon } from '@/components/inbox/row-icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatEventValue } from '@/lib/capi/status-label';
import { cn } from '@/lib/utils';
import type { CapiEventLog } from '@/types';

export type Platform = CapiEventLog['platform'];

export function PlatformIcon({ platform, className }: { platform: Platform; className?: string }) {
  return (
    <span role="img" aria-label={platform === 'google' ? 'Google' : 'Meta'} className="inline-flex shrink-0">
      {platform === 'google' ? (
        <GoogleIcon className={cn('size-4', className)} />
      ) : (
        <MetaIcon className={cn('size-4 text-[#0866ff] dark:text-[#5b9dff]', className)} />
      )}
    </span>
  );
}

/** `null`: an ad lead that has sent nothing yet. */
export type TickEvent = Pick<CapiEventLog, 'event_name' | 'status' | 'platform'> &
  Partial<Pick<CapiEventLog, 'value' | 'currency' | 'error_message'>>;

/** "Purchase · ₹5,000 sent to Meta", for the tick's hover and the lists. */
export function useEventText() {
  const t = useTranslations('AdEvents.tick');
  const locale = useLocale();
  return (event: TickEvent, withReason = true) => {
    const amount = formatEventValue(event.value, event.currency, locale);
    const text = t(event.status, {
      event: amount ? `${event.event_name} · ${amount}` : event.event_name,
      to: event.platform === 'google' ? 'Google' : 'Meta',
    });
    return withReason && event.status === 'failed' && event.error_message ? `${text}. ${event.error_message}` : text;
  };
}

const LOOK = {
  sent: { Icon: Check, color: 'bg-emerald-600' },
  failed: { Icon: X, color: 'bg-red-600' },
  pending: { Icon: Clock, color: 'bg-amber-500' },
  waiting: { Icon: Clock, color: 'bg-amber-500' },
  skipped_no_clid: { Icon: Minus, color: 'bg-muted-foreground/60' },
};

export function TickDisc({ status, className }: { status: CapiEventLog['status']; className?: string }) {
  const { Icon, color } = LOOK[status];
  return (
    <span aria-hidden className={cn('inline-grid size-4.5 shrink-0 place-items-center rounded-full text-white', color, className)}>
      <Icon strokeWidth={3} className="size-[65%]" />
    </span>
  );
}

/** Green sent, orange waiting, red failed; hovering says to which company. */
export function EventTick({ event, waitsFor, className }: {
  event: TickEvent | undefined;
  /** The company an ad lead without any event yet would report to. */
  waitsFor: Platform | null;
  className?: string;
}) {
  const t = useTranslations('AdEvents.tick');
  const text = useEventText();
  const platform = event?.platform ?? waitsFor;
  if (!platform) return null;
  const label = event ? text(event) : t('none', { to: platform === 'google' ? 'Google' : 'Meta' });
  return (
    <Tooltip>
      <TooltipTrigger render={<span role="img" aria-label={label} className="inline-flex" />}>
        <TickDisc status={event?.status ?? 'waiting'} className={className} />
      </TooltipTrigger>
      <TooltipContent className="flex max-w-80 items-center gap-2">
        <span className="grid size-5 shrink-0 place-items-center rounded bg-white">
          <PlatformIcon platform={platform} className="size-3.5 dark:text-[#0866ff]" />
        </span>
        <span>{label}</span>
      </TooltipContent>
    </Tooltip>
  );
}
