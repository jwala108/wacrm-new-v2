'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { kindsOf, type AdEvent } from '@/lib/capi/ad-events';
import { isEventName } from '@/lib/capi/events';
import { createClient } from '@/lib/supabase/client';

export const FIELD =
  'h-10 w-full rounded-lg border border-border bg-background px-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';

/**
 * Adds an event to the list, or changes one. Meta has one field, the name
 * that is sent; Google the conversion's name and its ID.
 */
export function EventForm({ event, events, platform, fixedOnly = false, onSaved, onCancel }: {
  /** Null for a new one. */
  event: AdEvent | null;
  events: AdEvent[];
  /** Left out: the person picks the company. */
  platform?: AdEvent['platform'];
  /** Click to WhatsApp: only Meta's own names that the list does not show yet. */
  fixedOnly?: boolean;
  onSaved: (saved: AdEvent) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('AdEvents.form');
  const { accountId } = useAuth();
  const [to, setTo] = useState<AdEvent['platform']>(event?.platform ?? platform ?? 'meta');
  const hidden = events.filter((e) => !e.is_on && kindsOf(e).includes('ctwa'));
  const [label, setLabel] = useState(event?.label ?? '');
  const [name, setName] = useState(event?.name ?? (fixedOnly ? (hidden[0]?.name ?? '') : ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const google = to === 'google';

  async function save() {
    const sent = name.trim();
    if (google ? !label.trim() : !sent) return setError(t('empty'));
    if (google ? sent !== '' && !/^\d{1,20}$/.test(sent) : !isEventName(sent)) return setError(t(google ? 'badId' : 'badName'));
    // A name of Meta's that was switched off comes back; it is not added twice, nor
    // as "lead" beside "Lead".
    const known = event ? null : (events.find((e) => e.platform === to && e.name?.toLowerCase() === sent.toLowerCase() && sent !== '') ?? null);
    if (known?.is_on) return setError(t('exists'));
    const target = event ?? known;
    const values = known && !google ? {} : google ? { name: sent || null, label: label.trim() } : { name: sent };
    setBusy(true);
    const table = createClient().from('ad_events');
    const { data, error: failed } = await (target
      ? table.update({ ...values, is_on: true }).eq('id', target.id)
      : table.insert({ account_id: accountId, platform: to, ...values })
    ).select('id, platform, name, label, is_on, is_default').single();
    setBusy(false);
    if (failed) return setError(t(failed.code === '23505' ? 'exists' : 'failed'));
    onSaved(data as AdEvent);
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="text-sm font-semibold text-foreground">{t(event ? 'edit' : 'add')}</p>
      {!event && !platform ? (
        <label className="flex flex-col gap-1 text-xs font-semibold">
          {t('goesTo')}
          <select value={to} onChange={(e) => setTo(e.target.value as AdEvent['platform'])} className={FIELD}>
            <option value="meta">Meta</option>
            <option value="google">Google Ads</option>
          </select>
        </label>
      ) : null}
      {google ? (
        <label className="flex flex-col gap-1 text-xs font-semibold">
          {t('label')}
          <Input value={label} maxLength={60} placeholder="Qualified lead" onChange={(e) => setLabel(e.target.value)} className={FIELD} />
        </label>
      ) : null}
      {fixedOnly && hidden.length === 0 ? null : (
        <label className="flex flex-col gap-1 text-xs font-semibold">
          {t(google ? 'id' : 'name')}
          {fixedOnly ? (
            <select value={name} onChange={(e) => setName(e.target.value)} className={FIELD}>
              {hidden.map((e) => <option key={e.id} value={e.name ?? ''}>{e.name}</option>)}
            </select>
          ) : (
            <Input
              value={name}
              maxLength={google ? 20 : 50}
              inputMode={google ? 'numeric' : undefined}
              placeholder={google ? '7012345680' : 'DemoBooked'}
              onChange={(e) => setName(e.target.value)}
              className={FIELD}
            />
          )}
        </label>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(google ? 'googleHint' : fixedOnly ? (hidden.length ? 'fixedHint' : 'allShown') : 'metaHint')}
      </p>
      {error ? <p role="alert" className="text-xs text-red-700 dark:text-red-400">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || (fixedOnly && hidden.length === 0)}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('save')}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </form>
  );
}
