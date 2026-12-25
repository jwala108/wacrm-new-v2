'use client';

import { Code2, FileUp, Footprints, Globe, HelpCircle, MessageCircle, Pencil, Users, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ChannelIcon, GoogleIcon, MetaIcon } from '@/components/inbox/row-icons';
import type { LeadSource } from '@/lib/contacts/lead-source';
import { cn } from '@/lib/utils';

const ICONS: Record<Exclude<LeadSource, 'meta' | 'google' | 'instagram' | 'messenger'>, LucideIcon> = {
  whatsapp: MessageCircle,
  website: Globe,
  referral: Users,
  walkin: Footprints,
  manual: Pencil,
  import: FileUp,
  api: Code2,
  other: HelpCircle,
};

/** The logo or symbol of a lead source. Its name shows on hover. `maybeAd`: somebody has to check it. */
export function LeadSourceIcon({ source, maybeAd = false, className }: { source: LeadSource; maybeAd?: boolean; className?: string }) {
  const name = useTranslations('Contacts.sources')(source);
  const t = useTranslations('Inbox.rowIcons');
  const label = maybeAd ? `${name}. ${t('maybeAd')}` : name;
  const size = cn('size-4', className);
  if (source === 'instagram' || source === 'messenger') return <ChannelIcon channel={source} className={className} />;
  const Icon = source === 'meta' || source === 'google' ? null : ICONS[source];
  return (
    <span role="img" aria-label={label} title={label} className="relative inline-flex shrink-0 text-muted-foreground">
      {source === 'meta' ? (
        <MetaIcon className={cn(size, 'text-[#0866ff] dark:text-[#5b9dff]')} />
      ) : source === 'google' ? (
        <GoogleIcon className={size} />
      ) : Icon ? (
        <Icon className={cn(size, source === 'whatsapp' && 'text-[#128c4b] dark:text-[#25d366]')} />
      ) : null}
      {maybeAd ? (
        <span className="absolute -right-1.5 -bottom-1 grid size-3 place-items-center rounded-full bg-amber-500 text-[8px] font-bold text-white ring-2 ring-card">?</span>
      ) : null}
    </span>
  );
}
