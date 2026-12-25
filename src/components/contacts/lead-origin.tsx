'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { LeadSourceIcon } from '@/components/contacts/lead-source-icon';
import { ContactReferralSourceLine } from '@/components/contacts/contact-referral-source';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { memberName, useMembers } from '@/hooks/use-members';
import { platformOf } from '@/lib/capi/ad-events';
import { PICKED_SOURCES, type LeadSource } from '@/lib/contacts/lead-source';
import { safeReferralUrl } from '@/lib/contacts/referral-source';
import { createClient } from '@/lib/supabase/client';

interface Origin {
  contactId: string;
  lead_source: LeadSource;
  ctwa_clid: string | null;
  ctwa_clid_at: string | null;
  source_set_by: string | null;
  source_set_at: string | null;
  source_hint: { headline?: string } | null;
  referral_source: unknown;
  referral_received_at: string | null;
  form: { source: LeadSource; lead_at: string; form_name: string | null; web: { url: string | null } | null } | null;
  headline: string | null;
}

/** Everything a person can put right, the ad companies first. */
const CHOICES = [...new Set<LeadSource>(['meta', 'google', 'whatsapp', ...PICKED_SOURCES])];

/** Where a lead first came from and what brought it last, with the campaign and the ad. */
export function useLeadOrigin(contactId: string, version: number, onChanged: () => void) {
  const t = useTranslations('AdEvents.origin');
  const { user } = useAuth();
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [names, setNames] = useState<{ contactId: string; campaign: string | null; ad: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const db = createClient();
    const [contact, form, click] = await Promise.all([
      db.from('contacts').select('lead_source, ctwa_clid, ctwa_clid_at, source_set_by, source_set_at, source_hint, referral_source, referral_received_at').eq('id', contactId).maybeSingle(),
      db.from('form_leads').select('source, lead_at, web, form_name').eq('contact_id', contactId).order('lead_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('ad_clicks').select('referral').eq('contact_id', contactId).order('clicked_at', { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (!contact.data) return;
    setOrigin({ ...contact.data, contactId, form: form.data, headline: click.data?.referral?.headline ?? null } as Origin);
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);

  const hasAd = origin?.contactId === contactId && platformOf(origin.ctwa_clid) === 'meta';
  useEffect(() => {
    if (!hasAd) return;
    let cancelled = false;
    void fetch(`/api/contacts/${contactId}/ad`)
      .then((r) => (r.ok ? r.json() : null))
      .then((ad) => !cancelled && ad && setNames({ ...ad, contactId }), () => undefined);
    return () => {
      cancelled = true;
    };
  }, [contactId, hasAd]);

  if (origin?.contactId !== contactId) return null;

  async function change(source: LeadSource) {
    setBusy(true);
    const { error } = await createClient().from('contacts').update({ lead_source: source }).eq('id', contactId);
    setBusy(false);
    if (error) return void toast.error(t('failed'));
    toast.success(t('changed'));
    await load();
    onChanged();
  }
  /** "No, WhatsApp": the source stays, only the question goes. */
  async function keep() {
    setBusy(true);
    const { error } = await createClient().from('contacts')
      .update({ source_hint: null, source_set_by: user?.id ?? null, source_set_at: new Date().toISOString() }).eq('id', contactId);
    setBusy(false);
    if (error) return void toast.error(t('failed'));
    await load();
    onChanged();
  }

  const { form } = origin;
  const clickPlatform = platformOf(origin.ctwa_clid);
  const clickNewer = clickPlatform && (!form || Date.parse(origin.ctwa_clid_at ?? '') >= Date.parse(form.lead_at));
  const latest: LeadSource = clickNewer ? clickPlatform : (form?.source ?? origin.lead_source);
  const page = safeReferralUrl(form?.web?.url);
  const campaign = (names?.contactId === contactId ? names.campaign : null) ?? (page && new URL(page).searchParams.get('utm_campaign'));
  const ad = (names?.contactId === contactId ? names.ad : null) ?? origin.headline;
  return {
    ...origin,
    latest,
    campaign,
    ad,
    /** What the latest visit was about, in a few words. */
    about: clickNewer || !form?.form_name ? (ad ?? campaign) : t('form', { name: form.form_name }),
    noClick: !clickPlatform && (origin.lead_source === 'meta' || origin.lead_source === 'google'),
    busy,
    change,
    keep,
  };
}

type LeadOriginData = NonNullable<ReturnType<typeof useLeadOrigin>>;

/** The line under the number: everybody sees at once where the lead came from. */
export function SourceLine({ origin, open, onToggle }: { origin: LeadOriginData; open: boolean; onToggle: () => void }) {
  const t = useTranslations('AdEvents.origin');
  const tSource = useTranslations('Contacts.sources');
  const again = origin.latest !== origin.lead_source;
  return (
    <div data-testid="lead-source">
      <button
        type="button"
        title={[tSource(origin.lead_source), !again && origin.about].filter(Boolean).join(' · ')}
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg bg-muted px-2.5 py-2 text-left text-sm outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <LeadSourceIcon source={origin.lead_source} />
        <span className="min-w-0 flex-1 truncate">
          <b className="font-semibold">{tSource(origin.lead_source)}</b>
          {!again && origin.about ? ` · ${origin.about}` : null}
        </span>
      </button>
      {again ? (
        <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <span className="shrink-0">{t('again')}</span>
          <LeadSourceIcon source={origin.latest} />
          <span className="truncate">{[tSource(origin.latest), origin.about].filter(Boolean).join(' · ')}</span>
        </p>
      ) : null}
    </div>
  );
}

/** Asks whether a lead that Meta told nothing about came from an ad. */
export function SourceQuestion({ origin }: { origin: LeadOriginData }) {
  const t = useTranslations('AdEvents.origin');
  const canEdit = useCan('send-messages');
  if (!origin.source_hint) return null;
  return (
    <div className="my-2 space-y-2.5 rounded-xl bg-amber-500/10 p-3">
      <div>
        <p className="text-sm font-semibold text-foreground">{t('maybe')}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-foreground/80">
          {origin.source_hint.headline ? t('maybeTextAd', { ad: origin.source_hint.headline }) : t('maybeText')}
        </p>
      </div>
      {canEdit ? (
        <div className="flex gap-2">
          <Button size="sm" disabled={origin.busy} onClick={() => void origin.change('meta')}>{t('yesMeta')}</Button>
          <Button size="sm" variant="outline" disabled={origin.busy} onClick={() => void origin.keep()}>{t('noWhatsApp')}</Button>
        </div>
      ) : null}
    </div>
  );
}

/** Everything about the source, and the way to put a wrong one right. */
export function SourceDetails({ origin }: { origin: LeadOriginData }) {
  const t = useTranslations('AdEvents.origin');
  const tSource = useTranslations('Contacts.sources');
  const format = useFormatter();
  const canEdit = useCan('send-messages');
  const { user } = useAuth();
  const members = useMembers();
  const rows = [
    ['first', origin.lead_source, true],
    ['latest', origin.latest !== origin.lead_source && origin.latest, true],
    ['campaign', origin.campaign, false],
    ['ad', origin.ad, false],
  ] as const;
  return (
    <div data-testid="lead-origin">
      <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2.5 gap-y-2 text-sm">
        {rows.map(([key, value, isSource]) => value ? (
          <div key={key} className="contents">
            <dt className="text-[13px] text-muted-foreground">{t(key)}</dt>
            <dd className="flex min-w-0 items-center gap-1.5">
              {isSource ? <><LeadSourceIcon source={value as LeadSource} /><span aria-hidden>{tSource(value as LeadSource)}</span></> : <span className="min-w-0 wrap-break-word">{value}</span>}
            </dd>
          </div>
        ) : null)}
      </dl>
      <ContactReferralSourceLine referralSource={origin.referral_source} receivedAt={origin.referral_received_at} />
      {origin.noClick ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t('noClick')}</p> : null}
      {canEdit ? (
        <label className="mt-2.5 flex flex-col gap-1 text-xs text-muted-foreground">
          {t('change')}
          <select
            value={origin.lead_source}
            disabled={origin.busy}
            onChange={(e) => void origin.change(e.target.value as LeadSource)}
            className="h-9 rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            {[...new Set([origin.lead_source, ...CHOICES])].map((s) => <option key={s} value={s}>{tSource(s)}</option>)}
          </select>
        </label>
      ) : null}
      {origin.source_set_at ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t('changedBy', {
            who: origin.source_set_by === user?.id ? t('you') : memberName(members.find((m) => m.user_id === origin.source_set_by)) || '-',
            when: format.dateTime(new Date(origin.source_set_at), { dateStyle: 'medium', timeStyle: 'short' }),
          })}
        </p>
      ) : null}
    </div>
  );
}
