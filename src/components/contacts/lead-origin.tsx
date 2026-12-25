'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { LeadSourceIcon } from '@/components/contacts/lead-source-icon';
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
  form: { source: LeadSource; lead_at: string; web: { url: string | null } | null } | null;
  headline: string | null;
}

/** Everything a person can put right, the ad companies first. */
const CHOICES = [...new Set<LeadSource>(['meta', 'google', 'whatsapp', ...PICKED_SOURCES])];

/**
 * Where a lead first came from and what brought it last, with the campaign
 * and the ad; and the way to put a wrong source right.
 */
export function LeadOrigin({ contactId, onUpdated, className }: {
  contactId: string;
  onUpdated?: () => void;
  className?: string;
}) {
  const t = useTranslations('AdEvents.origin');
  const tSource = useTranslations('Contacts.sources');
  const format = useFormatter();
  const canEdit = useCan('send-messages');
  const { user } = useAuth();
  const members = useMembers();
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [names, setNames] = useState<{ contactId: string; campaign: string | null; ad: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const db = createClient();
    const [contact, form, click] = await Promise.all([
      db.from('contacts').select('lead_source, ctwa_clid, ctwa_clid_at, source_set_by, source_set_at, source_hint').eq('id', contactId).maybeSingle(),
      db.from('form_leads').select('source, lead_at, web').eq('contact_id', contactId).order('lead_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('ad_clicks').select('referral').eq('contact_id', contactId).order('clicked_at', { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (!contact.data) return;
    setOrigin({ ...contact.data, contactId, form: form.data, headline: click.data?.referral?.headline ?? null } as Origin);
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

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
    onUpdated?.();
  }
  /** "No, WhatsApp": the source stays, only the question goes. */
  async function keep() {
    setBusy(true);
    const { error } = await createClient().from('contacts')
      .update({ source_hint: null, source_set_by: user?.id ?? null, source_set_at: new Date().toISOString() }).eq('id', contactId);
    setBusy(false);
    if (error) return void toast.error(t('failed'));
    await load();
    onUpdated?.();
  }

  const { form } = origin;
  const clickPlatform = platformOf(origin.ctwa_clid);
  const clickNewer = clickPlatform && (!form || Date.parse(origin.ctwa_clid_at ?? '') >= Date.parse(form.lead_at));
  const latest: LeadSource = clickNewer ? clickPlatform : (form?.source ?? origin.lead_source);
  const page = safeReferralUrl(form?.web?.url);
  const campaign = (names?.contactId === contactId ? names.campaign : null) ?? (page && new URL(page).searchParams.get('utm_campaign'));
  const ad = (names?.contactId === contactId ? names.ad : null) ?? origin.headline;
  const noClick = !clickPlatform && (origin.lead_source === 'meta' || origin.lead_source === 'google');

  return (
    <section aria-label={t('title')} className={className} data-testid="lead-origin">
      {origin.source_hint ? (
        <div className="mb-3 space-y-2.5 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3">
          <div>
            <p className="text-sm font-semibold text-foreground">{t('maybe')}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-foreground/80">
              {origin.source_hint.headline ? t('maybeTextAd', { ad: origin.source_hint.headline }) : t('maybeText')}
            </p>
          </div>
          {canEdit ? (
            <div className="flex gap-2">
              <Button size="sm" className="flex-1" disabled={busy} onClick={() => void change('meta')}>{t('yesMeta')}</Button>
              <Button size="sm" variant="outline" className="flex-1" disabled={busy} onClick={() => void keep()}>{t('noWhatsApp')}</Button>
            </div>
          ) : null}
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-2.5 text-sm">
        {([['first', origin.lead_source], ['latest', latest]] as const).map(([key, source]) => (
          <div key={key} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{t(key)}</dt>
            <dd className="mt-0.5 flex items-center gap-1.5"><LeadSourceIcon source={source} /><span aria-hidden>{tSource(source)}</span></dd>
          </div>
        ))}
        {([['campaign', campaign], ['ad', ad]] as const).map(([key, name]) => name ? (
          <div key={key} className="col-span-2 min-w-0">
            <dt className="text-xs text-muted-foreground">{t(key)}</dt>
            <dd className="mt-0.5 wrap-break-word text-foreground">{name}</dd>
          </div>
        ) : null)}
      </dl>
      {noClick ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t('noClick')}</p> : null}
      {canEdit ? (
        <label className="mt-2.5 flex flex-col gap-1 text-xs text-muted-foreground">
          {t('change')}
          <select
            value={origin.lead_source}
            disabled={busy}
            onChange={(e) => void change(e.target.value as LeadSource)}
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
    </section>
  );
}
