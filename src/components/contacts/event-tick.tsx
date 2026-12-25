'use client';

import { Check, Clock, Minus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { GoogleIcon, MetaIcon } from '@/components/inbox/row-icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { platformOf } from '@/lib/capi/ad-events';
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

/** Green sent, orange waiting, red failed; hovering says to which company. Nothing for a lead without an ad. */
export function EventTick({ event, lead, className }: {
  event: TickEvent | undefined;
  lead: { ctwa_clid?: string | null; lead_source?: string | null };
  className?: string;
}) {
  const t = useTranslations('AdEvents.tick');
  const text = useEventText();
  const shown = event?.status === 'skipped_no_clid' ? undefined : event;
  const clicked = platformOf(lead.ctwa_clid);
  const source = lead.lead_source === 'meta' || lead.lead_source === 'google' ? lead.lead_source : null;
  const platform = shown?.platform ?? clicked ?? source;
  if (!platform) return null;
  const to = platform === 'google' ? 'Google' : 'Meta';
  const label = shown ? text(shown) : t(clicked ? 'none' : 'skipped_no_clid', { to });
  return (
    <Tooltip>
      <TooltipTrigger delay={100} render={<span role="img" aria-label={label} className="inline-flex" />}>
        <TickDisc status={shown?.status ?? (clicked ? 'waiting' : 'skipped_no_clid')} className={className} />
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
