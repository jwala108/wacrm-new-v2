'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, ExternalLink, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { PlatformIcon, TickDisc } from '@/components/contacts/event-tick';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { LeadStage } from '@/types';
import { FIELD } from './event-form';
import { MetaForm, type MetaConfig } from './meta-form';

interface Google {
  connected: boolean;
  customer_id: string | null;
  login_customer_id: string | null;
  service_email: string | null;
  link: string | null;
  link_slug: string | null;
  link_phone: string | null;
  link_text: string | null;
  leads_url: string;
  leads_key: string;
}
const ERRORS = [
  'bad_key_file', 'bad_customer_id', 'no_key_file', 'no_conversion_id', 'google_refused', 'bad_slug', 'bad_phone', 'bad_text', 'slug_taken',
] as const;

const BOX = 'rounded-xl border border-border bg-card';
const LABEL = 'flex flex-col gap-1 text-xs font-semibold';

function CopyLine({ label, value }: { label: string; value: string }) {
  const t = useTranslations('AdEvents.connect');
  return (
    <div className="flex items-center gap-2">
      <code aria-label={label} className="min-w-0 flex-1 rounded-lg bg-muted px-3 py-2 text-xs break-all">{value}</code>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={t('copyOf', { what: label })}
        onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success(t('copied')), () => toast.error(t('failed')))}
      >
        <Copy className="size-3.5" />
        {t('copy')}
      </Button>
    </div>
  );
}

/** Where the events go, and the link and form that bring the Google click along. */
export function ConnectionsTab({ stages }: { stages: LeadStage[] }) {
  const t = useTranslations('AdEvents.connect');
  const [google, setGoogle] = useState<Google | null>(null);
  const [meta, setMeta] = useState<MetaConfig | null>(null);
  const [metaOpen, setMetaOpen] = useState(false);
  const [state, setState] = useState<'loading' | 'failed' | 'ready'>('loading');
  const [steps, setSteps] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const get = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(url))));
    Promise.all([get('/api/google-ads'), get('/api/capi/config')]).then(
      ([ads, capi]) => {
        setGoogle(ads as Google);
        setMeta(capi as MetaConfig | null);
        setState('ready');
      },
      () => setState('failed'),
    );
  }, []);

  async function call(method: 'PUT' | 'DELETE', body?: unknown): Promise<boolean> {
    setBusy(true);
    const res = await fetch('/api/google-ads', {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }).catch(() => null);
    const answer = (await res?.json().catch(() => null)) as (Google & { error?: string; reason?: string }) | null;
    setBusy(false);
    if (!res?.ok || !answer) {
      const code = ERRORS.find((e) => e === answer?.error);
      toast.error(code ? t(`errors.${code}`) : t('failed'), { description: answer?.reason ?? undefined });
      return false;
    }
    setGoogle(answer);
    return true;
  }

  if (state === 'loading') return <Loader2 className="size-5 animate-spin text-muted-foreground" />;
  if (state === 'failed' || !google) return <p role="alert" className="text-sm text-red-700 dark:text-red-400">{t('failed')}</p>;

  const metaOn = Boolean(meta?.dataset_id && meta.is_enabled);
  const connected = (
    <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
      <TickDisc status="sent" />
      {t('connected')}
    </span>
  );
  const rows = (keys: readonly ('ctwa' | 'form' | 'page' | 'gpage' | 'glink' | 'gform')[]) => (
    <dl className="divide-y divide-border border-t border-border text-sm">
      {keys.map((k) => (
        <div key={k} className="flex flex-wrap gap-x-3 px-4 py-2.5">
          <dt className="flex-[1_1_10rem]">{t(`rows.${k}.name`)}</dt>
          <dd className="flex-[1_1_10rem] text-muted-foreground">{t(`rows.${k}.how`)}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <section className={BOX}>
          <div className="flex flex-wrap items-center gap-3 p-4">
            <PlatformIcon platform="meta" className="size-6" />
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold">{t('metaTitle')}</h3>
              <p className="text-xs text-muted-foreground">{t('goTo', { to: 'Meta' })}</p>
            </div>
            {metaOn ? connected : null}
            <Button size="sm" variant={metaOn ? 'outline' : 'default'} aria-expanded={metaOpen} onClick={() => setMetaOpen((v) => !v)}>
              {metaOn ? t('metaSettings') : t('connectMeta')}
            </Button>
          </div>
          {rows(['ctwa', 'form', 'page'])}
        </section>
        <section className={BOX}>
          <div className="flex flex-wrap items-center gap-3 p-4">
            <PlatformIcon platform="google" className="size-6" />
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold">{t('googleTitle')}</h3>
              <p className="text-xs text-muted-foreground">
                {google.connected ? t('customer', { id: google.customer_id ?? '' }) : t('goTo', { to: 'Google Ads' })}
              </p>
            </div>
            {google.connected ? (
              <>
                {connected}
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => window.confirm(t('disconnectAsk')) && void call('DELETE')}>
                  {t('disconnect')}
                </Button>
              </>
            ) : (
              <Button size="sm" aria-expanded={steps} onClick={() => setSteps((v) => !v)}>{t('connectGoogle')}</Button>
            )}
          </div>
          {rows(['gpage', 'glink', 'gform'])}
        </section>
      </div>

      {metaOpen ? <MetaForm config={meta} stages={stages} onSaved={setMeta} /> : null}
      {steps && !google.connected ? <GoogleSteps google={google} busy={busy} call={call} /> : null}
      <LinkForm google={google} busy={busy} call={call} />

      <section className={`${BOX} space-y-3 p-4`}>
        <div>
          <h3 className="font-semibold">{t('leadForm.title')}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t('leadForm.text')}</p>
        </div>
        <CopyLine label={t('leadForm.url')} value={google.leads_url} />
        <CopyLine label={t('leadForm.key')} value={google.leads_key} />
      </section>
    </div>
  );
}

type Part = { google: Google; busy: boolean; call: (method: 'PUT' | 'DELETE', body?: unknown) => Promise<boolean> };

function GoogleSteps({ google, busy, call }: Part) {
  const t = useTranslations('AdEvents.connect');
  const [customer, setCustomer] = useState(google.customer_id ?? '');
  const [manager, setManager] = useState(google.login_customer_id ?? '');
  return (
    <section className={`${BOX} p-4`}>
      <h3 className="font-semibold">{t('connectGoogle')}</h3>
      <ol className="mt-3 list-decimal space-y-4 pl-5 text-sm marker:font-semibold">
        <li className="space-y-2">
          <p>{t('steps.key')}</p>
          <a
            href="https://developers.google.com/data-manager/api/devguides/quickstart/set-up-access"
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-fit items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            {t('steps.keyHelp')}
            <ExternalLink className="size-3" />
          </a>
          <Input
            type="file"
            accept="application/json,.json"
            aria-label={t('steps.keyFile')}
            disabled={busy}
            className="max-w-sm"
            onChange={(e) => {
              const input = e.target;
              void input.files?.[0]?.text().then((key_file) => call('PUT', { key_file })).finally(() => (input.value = ''));
            }}
          />
        </li>
        <li className="space-y-2">
          <p>{t('steps.email')}</p>
          {google.service_email
            ? <CopyLine label={t('steps.emailLabel')} value={google.service_email} />
            : <p className="text-xs text-muted-foreground">{t('steps.emailLater')}</p>}
        </li>
        <li><p>{t('steps.conversion')}</p></li>
        <li>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void call('PUT', { connect: true, customer_id: customer, login_customer_id: manager }).then((ok) => ok && toast.success(t('connected')));
            }}
          >
            <label className={LABEL}>
              {t('steps.customer')}
              <Input value={customer} inputMode="numeric" placeholder="123-456-7890" onChange={(e) => setCustomer(e.target.value)} className={`${FIELD} w-44`} />
            </label>
            <label className={LABEL}>
              {t('steps.manager')}
              <Input value={manager} inputMode="numeric" placeholder="123-456-7890" onChange={(e) => setManager(e.target.value)} className={`${FIELD} w-44`} />
            </label>
            <Button type="submit" className="h-10" disabled={busy || !google.service_email || !customer.trim()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('steps.test')}
            </Button>
          </form>
        </li>
      </ol>
    </section>
  );
}

function LinkForm({ google, busy, call }: Part) {
  const t = useTranslations('AdEvents.connect.link');
  const [slug, setSlug] = useState(google.link_slug ?? '');
  const [phone, setPhone] = useState(google.link_phone ?? '');
  const [text, setText] = useState(google.link_text ?? '');
  return (
    <section className={`${BOX} space-y-3 p-4`}>
      <div>
        <h3 className="font-semibold">{t('title')}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t('text')}</p>
      </div>
      {google.link ? <CopyLine label={t('title')} value={google.link} /> : null}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void call('PUT', { link_slug: slug, link_phone: phone, link_text: text }).then((ok) => ok && toast.success(t('saved')));
        }}
      >
        <label className={LABEL}>
          {t('slug')}
          <Input value={slug} maxLength={60} placeholder="refer-earn" onChange={(e) => setSlug(e.target.value)} className={`${FIELD} w-44`} />
        </label>
        <label className={LABEL}>
          {t('phone')}
          <Input value={phone} inputMode="tel" placeholder="919876543210" onChange={(e) => setPhone(e.target.value)} className={`${FIELD} w-44`} />
        </label>
        <label className={`${LABEL} flex-[1_1_14rem]`}>
          {t('message')}
          <Input value={text} maxLength={200} placeholder={t('messageExample')} onChange={(e) => setText(e.target.value)} className={FIELD} />
        </label>
        <Button type="submit" variant="outline" className="h-10" disabled={busy || !slug.trim() || !phone.trim()}>{t('save')}</Button>
      </form>
    </section>
  );
}
