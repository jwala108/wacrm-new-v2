'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

import { BrandLogo } from '@/components/brand/brand';
import { dayName, MONDAY_FIRST } from '@/components/drip/campaign-rules';
import { Chip } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { useFeature } from '@/hooks/use-view';
import { browserTimeZone, listTimeZones } from '@/lib/automations/time-of-day';
import { BRAND_NAME_MAX, DEFAULT_BRAND_NAME } from '@/lib/brand/brand';
import { logoFromFile } from '@/lib/brand/logo-file';
import { CURRENCIES } from '@/lib/currency';
import { officeHours, type OfficeTiming } from '@/lib/drip/types';
import { parseReplyTarget } from '@/lib/settings/reply-target';
import { createClient } from '@/lib/supabase/client';

const FIELD =
  'h-10 w-full rounded-lg border border-input bg-card px-2.5 text-base text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm';

interface Saved {
  name: string;
  logo: string | null;
  currency: string;
  reply: string;
  office: OfficeTiming;
}

/** Settings > My account > Business: what holds for the whole team. Owner and admins only. */
export function BusinessPanel() {
  const t = useTranslations('Settings.business');
  const { accountId, refreshProfile } = useAuth();
  const router = useRouter();
  const branding = useFeature('branding');
  const [saved, setSaved] = useState<Saved | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    const [account, campaigns, settings] = await Promise.all([
      db.from('accounts').select('brand_name, brand_logo, default_currency, reply_target_minutes, office_hours').eq('id', accountId).single(),
      db.from('drip_campaigns').select('timezone, send_days, send_from, send_to').eq('account_id', accountId).order('created_at').limit(1),
      db.from('follow_up_settings').select('timezone, send_time').eq('account_id', accountId).maybeSingle(),
    ]);
    if (account.error || campaigns.error || settings.error) return setFailed(true);
    const now = officeHours(campaigns.data, settings.data, account.data.office_hours);
    setFailed(false);
    setSaved({
      name: account.data.brand_name ?? '',
      logo: account.data.brand_logo,
      currency: account.data.default_currency,
      reply: String(account.data.reply_target_minutes),
      office: { days: now.send_days, from: now.from, to: now.to, tz: now.timezone },
    });
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (failed) return <p role="alert" className="text-sm text-destructive">{t('loadFailed')}</p>;
  if (!saved) return <Loader2 className="size-5 animate-spin text-muted-foreground" />;

  /** Saves one box and shows what the database now has. */
  async function save(work: PromiseLike<{ error: unknown }>): Promise<void> {
    const { error } = await work;
    if (error) {
      console.error('[business settings]', error);
      toast.error(t('saveFailed'));
      return;
    }
    await Promise.all([load(), refreshProfile()]);
    toast.success(t('saved'));
  }
  const account = (values: Record<string, unknown>) => createClient().from('accounts').update(values).eq('id', accountId!);

  return (
    <div className="max-w-2xl space-y-4">
      {branding && <Branding
        saved={saved}
        save={(name, logo) =>
          save(account({
            brand_name: name || null,
            ...(logo !== saved.logo && { brand_logo: logo, brand_logo_at: logo && new Date().toISOString() }),
          })).then(() => router.refresh()) // the tab's title and icon
        }
      />}
      <Money saved={saved} save={(currency, minutes) => save(account({ default_currency: currency, reply_target_minutes: minutes }))} />
      <Office
        saved={saved.office}
        save={(o) => save(createClient().rpc('set_office_hours', { p_days: o.days, p_from: o.from, p_to: o.to, p_tz: o.tz }))}
      />
    </div>
  );
}

/** One box with its own Save. */
function Box({ title, text, ready, onSave, children }: {
  title: string;
  text: string;
  ready: boolean;
  onSave: () => Promise<void>;
  children: ReactNode;
}) {
  const t = useTranslations('Settings.business');
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{title}</CardTitle>
        <CardDescription className="text-muted-foreground">{text}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            void onSave().finally(() => setBusy(false));
          }}
        >
          {children}
          <Button type="submit" className="h-10" disabled={busy || !ready}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('save')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

const LABEL = 'block space-y-1.5 text-sm font-medium text-foreground';
const HINT = 'block text-xs font-normal text-muted-foreground';

function Branding({ saved, save }: { saved: Saved; save: (name: string, logo: string | null) => Promise<void> }) {
  const t = useTranslations('Settings.business.brand');
  const tLogin = useTranslations('LoginPage');
  const [name, setName] = useState(saved.name);
  const [logo, setLogo] = useState(saved.logo);
  const file = useRef<HTMLInputElement>(null);
  const shown = name.trim() || DEFAULT_BRAND_NAME;

  async function pick(input: HTMLInputElement) {
    const chosen = input.files?.[0];
    input.value = '';
    if (!chosen) return;
    try {
      setLogo(await logoFromFile(chosen));
    } catch {
      toast.error(t('badFile'));
    }
  }

  return (
    <Box title={t('title')} text={t('text')} ready={name.trim() !== saved.name || logo !== saved.logo} onSave={() => save(name.trim(), logo)}>
      <div className="flex flex-wrap items-center gap-3">
        <BrandLogo logo={logo} className="size-14" />
        <input ref={file} type="file" hidden aria-label={t('upload')} accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => void pick(e.target)} />
        <Button type="button" variant="outline" className="h-10" onClick={() => file.current?.click()}>
          <Upload className="size-4" />
          {t('upload')}
        </Button>
        {logo ? <Button type="button" variant="ghost" className="h-10" onClick={() => setLogo(null)}>{t('remove')}</Button> : null}
        <span className="w-full text-xs text-muted-foreground">{t('fileHint')}</span>
      </div>
      <label className={LABEL}>
        {t('name')}
        <Input value={name} maxLength={BRAND_NAME_MAX} placeholder={DEFAULT_BRAND_NAME} onChange={(e) => setName(e.target.value)} className="h-10 font-normal" />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">{t('signIn')}</p>
          <div className="flex flex-col items-center gap-2 py-3 text-center">
            <BrandLogo logo={logo} className="size-10" />
            <strong className="text-base wrap-anywhere">{tLogin('titleWelcome', { brand: shown })}</strong>
          </div>
        </div>
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">{t('app')}</p>
          <div className="flex items-center gap-3 py-5">
            <BrandLogo logo={logo} className="size-10" />
            <strong className="min-w-0 truncate">{shown}</strong>
          </div>
        </div>
      </div>
    </Box>
  );
}

function Money({ saved, save }: { saved: Saved; save: (currency: string, minutes: number) => Promise<void> }) {
  const t = useTranslations('Settings.business.money');
  const [currency, setCurrency] = useState(saved.currency);
  const [reply, setReply] = useState(saved.reply);
  const minutes = parseReplyTarget(reply);
  return (
    <Box
      title={t('title')}
      text={t('text')}
      ready={minutes !== null && (currency !== saved.currency || reply !== saved.reply)}
      onSave={() => save(currency, minutes!)}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={LABEL}>
          {t('currency')}
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={FIELD}>
            {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} {c.label}</option>)}
          </select>
          <span className={HINT}>{t('currencyHint')}</span>
        </label>
        <label className={LABEL}>
          {t('reply')}
          <Input type="number" inputMode="numeric" min={1} max={1440} value={reply} aria-invalid={minutes === null} onChange={(e) => setReply(e.target.value)} className="h-10 font-normal" />
          <span className={HINT}>{t(minutes === null ? 'replyWrong' : 'replyHint')}</span>
        </label>
      </div>
    </Box>
  );
}

function Office({ saved, save }: { saved: OfficeTiming; save: (office: OfficeTiming) => Promise<void> }) {
  const t = useTranslations('Settings.business.office');
  const locale = useLocale();
  const [office, setOffice] = useState(saved);
  const [zones] = useState(() => listTimeZones(saved.tz));
  const set = (change: Partial<OfficeTiming>) => setOffice({ ...office, ...change });
  const wrong = office.from >= office.to;
  return (
    // Always ready: the first save also joins what each feature kept for itself.
    <Box title={t('title')} text={t('text')} ready={!wrong && office.days.length > 0} onSave={() => save(office)}>
      <div role="group" aria-label={t('days')} className="flex flex-wrap gap-2">
        {MONDAY_FIRST.map((day) => {
          const on = office.days.includes(day);
          return (
            <Chip key={day} pressed={on} disabled={on && office.days.length === 1} onClick={() => set({ days: on ? office.days.filter((d) => d !== day) : [...office.days, day] })}>
              {dayName(day, locale)}
            </Chip>
          );
        })}
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_1fr_2fr]">
        <label className={LABEL}>
          {t('from')}
          <Input type="time" required value={office.from} onChange={(e) => set({ from: e.target.value })} className="h-10 font-normal" />
        </label>
        <label className={LABEL}>
          {t('to')}
          <Input type="time" required value={office.to} aria-invalid={wrong} onChange={(e) => set({ to: e.target.value })} className="h-10 font-normal" />
        </label>
        <label className={LABEL}>
          {t('zone')}
          <select value={office.tz} onChange={(e) => set({ tz: e.target.value })} className={FIELD}>
            {zones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}
          </select>
        </label>
      </div>
      {wrong ? <p role="alert" className="text-xs text-destructive">{t('wrong')}</p> : null}
      {office.tz !== browserTimeZone() ? (
        <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => set({ tz: browserTimeZone() })}>
          {t('mine', { zone: browserTimeZone().replaceAll('_', ' ') })}
        </button>
      ) : null}
      <p className="text-xs text-muted-foreground">{t('campaigns')}</p>
    </Box>
  );
}
