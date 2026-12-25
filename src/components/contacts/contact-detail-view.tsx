'use client';

import { useTranslations } from 'next-intl';

import { LeadPanel } from '@/components/leads/lead-panel';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useMediaQuery } from '@/hooks/use-media-query';

/** The lead panel over a list: from the right, on a phone from below. */
export function ContactDetailView({ open, onOpenChange, contactId, onUpdated }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contactId: string | null;
  onUpdated: () => void;
}) {
  const t = useTranslations('LeadPanel');
  const phone = useMediaQuery('(max-width: 40rem)');
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={phone ? 'bottom' : 'right'}
        showCloseButton={false}
        className="gap-0 overflow-hidden border-border bg-card p-0 data-[side=bottom]:h-[88dvh] data-[side=bottom]:rounded-t-2xl data-[side=right]:w-full data-[side=right]:sm:max-w-[400px]"
      >
        <SheetTitle className="sr-only">{t('title')}</SheetTitle>
        {contactId ? (
          <LeadPanel key={contactId} contactId={contactId} onClose={() => onOpenChange(false)} onUpdated={onUpdated} className="min-h-0 flex-1" />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
