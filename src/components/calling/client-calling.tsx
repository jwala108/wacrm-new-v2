'use client';

import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, ChevronRight, Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import { Box, Hint } from '@/components/drip/parts';
import { CARD } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Segments } from '@/components/ui/segments';
import { Textarea } from '@/components/ui/textarea';
import { rupees } from '@/lib/billing/spend';
import type { CallingAnswer, CallRow, CallSettings } from '@/lib/calling/calls';
import { cn } from '@/lib/utils';

import { CallDetails, CallStatusPill } from './call-details';
import { Field, Listen, RechargeDialog, useSend } from './parts';

/** A client's own page: balance, model, what the AI says, and the calls. */
export function ClientCalling() {
  const t = useTranslations('Calling');
  const { data, failed, load } = useLoad<CallingAnswer>('/api/calling');
  const paid = useSearchParams().get('paid');
  const [paying, setPaying] = useState(false);
  const running = data?.calls.some((c) => c.status === 'calling');
  // Razorpay and the call tell the server, not this page.
  useEffect(() => {
    if (!running && !paid) return;
    const timer = setInterval(() => void load(), 8000);
    return () => clearInterval(timer);
  }, [running, paid, load]);
  if (!data) return <Waiting failed={failed} onRetry={load} />;

  const { settings, models } = data;
  const model = models.find((m) => m.id === settings.model_id);
  const free = data.balance - data.held;
  const missing = [
    ...(!model ? ['model' as const] : []),
    ...(!settings.business || !settings.script ? ['script' as const] : []),
    ...(!data.number ? ['number' as const] : []),
    ...(model && free < model.price * model.max_minutes ? ['balance' as const] : []),
  ];

  return (
    <div className="space-y-5">
      <section aria-label={t('balance')} className={cn(CARD, 'grid gap-5 p-5 sm:grid-cols-3')}>
        <div className="sm:col-span-1">
          <p className="text-sm text-muted-foreground">{t('balance')}</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums">{rupees(data.balance)}</p>
          {model ? <p className="mt-1 text-xs text-muted-foreground">{t('enoughFor', { count: Math.floor(Math.max(free, 0) / model.price) })}</p> : null}
          {data.held ? <p className="text-xs text-muted-foreground">{t('held', { amount: rupees(data.held) })}</p> : null}
        </div>
        <div>
          <p className="text-sm text-muted-foreground">{t('thisMonth')}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{t('minutes', { count: data.month.minutes })}</p>
          <p className="mt-1 text-xs text-muted-foreground tabular-nums">{rupees(data.month.charge)}</p>
        </div>
        <div className="flex items-start sm:justify-end">
          {data.canPay ? <Button className="min-h-10" onClick={() => setPaying(true)}>{t('addMoney')}</Button> : <p className="max-w-[28ch] text-sm text-muted-foreground sm:text-right">{t('askAgency')}</p>}
        </div>
      </section>
      {paid ? <p className="text-sm text-emerald-700 dark:text-emerald-300">{t('paid')}</p> : null}
      {missing.length ? (
        <div className={cn(CARD, 'px-5 py-4')}>
          <p className="text-sm font-medium">{t('toStart')}</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">{missing.map((x) => <li key={x}>{t(`missing.${x}`)}</li>)}</ul>
        </div>
      ) : null}

      <Models data={data} onSaved={load} />
      <Script settings={settings} onSaved={load} />

      <Box title={t('numberTitle')} text={data.number ? t('numberText', { number: data.number }) : t('missing.number')} />

      <Calls calls={data.calls} onChanged={load} />
      {data.money.length ? <Money money={data.money} /> : null}
      <p className="text-xs text-muted-foreground">{t('rules')}</p>
      {paying ? <RechargeDialog url="/api/calling/recharge" onClose={() => setPaying(false)} /> : null}
    </div>
  );
}

function Models({ data, onSaved }: { data: CallingAnswer; onSaved: () => Promise<void> }) {
  const t = useTranslations('Calling');
  const { busy, send } = useSend();
  const { models, settings } = data;
  const use = async (id: string, name: string) => {
    if (!(await send('/api/calling', { modelId: id }, 'PUT'))) return;
    toast.success(t('nowUsing', { name }));
    await onSaved();
  };
  return (
    <section aria-label={t('models')} className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">{t('models')}</h2>
        <p className="text-sm text-muted-foreground">{t('modelsText')}</p>
      </div>
      {settings.model_id && !models.some((m) => m.id === settings.model_id) ? <Hint>{t('modelGone')}</Hint> : null}
      {!models.length ? <p className={cn(CARD, 'px-5 py-8 text-center text-sm text-muted-foreground')}>{t('noModels')}</p> : null}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {models.map((m) => {
          const on = m.id === settings.model_id;
          return (
            <li key={m.id} className={cn(CARD, 'flex flex-col gap-3 p-5', on && 'border-primary ring-1 ring-primary')}>
              <div className="flex-1">
                <h3 className="font-semibold">{m.name}</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">{m.about}</p>
              </div>
              <p className="text-sm"><span className="text-xl font-semibold tabular-nums">{rupees(m.price)}</span> {t('aMinute')}</p>
              <div className="flex flex-wrap items-center gap-2">
                {on ? (
                  <span className="inline-flex h-8 items-center gap-1.5 text-sm font-medium text-primary"><Check aria-hidden className="size-4" />{t('inUse')}</span>
                ) : (
                  <Button disabled={busy} onClick={() => void use(m.id, m.name)} aria-label={t('useNamed', { name: m.name })}>{t('use')}</Button>
                )}
                {m.has_sample ? <Listen model={m.id} name={m.name} /> : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Script({ settings, onSaved }: { settings: CallSettings; onSaved: () => Promise<void> }) {
  const t = useTranslations('Calling');
  const { busy, send } = useSend();
  const [form, setForm] = useState(settings);
  const set = (change: Partial<CallSettings>) => setForm((f) => ({ ...f, ...change }));
  const save = async () => {
    const { business, opening, script, language, call_from, call_to } = form;
    if (!(await send('/api/calling', { business, opening, script, language, call_from, call_to }, 'PUT'))) return;
    toast.success(t('saved'));
    await onSaved();
  };
  return (
    <Box title={t('scriptTitle')} text={t('scriptText')}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="call-business" label={t('business')}>
            <Input id="call-business" className="h-10" required maxLength={80} value={form.business} onChange={(e) => set({ business: e.target.value })} />
          </Field>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t('language')}</p>
            <Segments label={t('language')} value={form.language} options={[{ value: 'hi', label: t('languages.hi') }, { value: 'en', label: t('languages.en') }]} onPick={(language) => set({ language })} />
          </div>
        </div>
        <Field id="call-opening" label={t('opening')} hint={t('openingHint', { business: form.business || t('yourBusiness') })}>
          <Input id="call-opening" className="h-10" maxLength={300} placeholder={t('openingExample')} value={form.opening} onChange={(e) => set({ opening: e.target.value })} />
        </Field>
        <Field id="call-script" label={t('script')} hint={t('scriptHint')}>
          <Textarea id="call-script" required maxLength={8000} rows={7} placeholder={t('scriptExample')} value={form.script} onChange={(e) => set({ script: e.target.value })} />
        </Field>
        <div className="flex flex-wrap items-end gap-3">
          <Field id="call-from" label={t('from')}>
            <Input id="call-from" type="time" className="h-10 w-32" required min="09:00" max="21:00" value={form.call_from} onChange={(e) => set({ call_from: e.target.value })} />
          </Field>
          <Field id="call-to" label={t('to')}>
            <Input id="call-to" type="time" className="h-10 w-32" required min="09:00" max="21:00" value={form.call_to} onChange={(e) => set({ call_to: e.target.value })} />
          </Field>
          <Button type="submit" className="ml-auto min-h-10" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{t('save')}</Button>
        </div>
      </form>
    </Box>
  );
}

function Calls({ calls, onChanged }: { calls: CallRow[]; onChanged: () => Promise<void> }) {
  const t = useTranslations('Calling');
  const format = useFormatter();
  const [open, setOpen] = useState<string | null>(null);
  const [lead, setLead] = useState<string | null>(null);
  const cell = 'px-3 py-2.5 text-right tabular-nums whitespace-nowrap last:pr-4';
  return (
    <section aria-label={t('calls')} className="space-y-3">
      <h2 className="text-base font-semibold">{t('calls')}</h2>
      {!calls.length ? <p className={cn(CARD, 'px-5 py-8 text-center text-sm text-muted-foreground')}>{t('noCalls')}</p> : (
        <div className={cn(CARD, 'max-h-[36rem] overflow-auto')} role="region" aria-label={t('calls')} tabIndex={0}>
          <table className="w-full min-w-140 text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2.5 pl-4 text-left font-medium">{t('lead')}</th>
                <th scope="col" className="px-3 py-2.5 text-left font-medium">{t('result')}</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">{t('billed')}</th>
                <th scope="col" className="px-3 py-2.5 pr-4 text-right font-medium">{t('cost')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {calls.map((c) => {
                const more = Boolean(c.summary || c.recorded || c.transcript);
                return (
                  <Fragment key={c.id}>
                    <tr>
                      <th scope="row" className="px-3 py-2.5 pl-4 text-left font-normal">
                        {c.contactId ? <button type="button" onClick={() => setLead(c.contactId)} className="cursor-pointer rounded text-left font-medium outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">{c.lead || t('noName')}</button> : <span className="text-muted-foreground">{t('leadGone')}</span>}
                        <span className="block text-xs text-muted-foreground">{format.dateTime(new Date(c.at), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}, {c.model}</span>
                      </th>
                      <td className="px-3 py-2.5">
                        {more ? (
                          <button type="button" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)} className="inline-flex cursor-pointer items-center gap-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('detailsOf', { name: c.lead || t('noName') })}>
                            <CallStatusPill status={c.status} /><ChevronRight aria-hidden className={cn('size-4 text-muted-foreground transition-transform', open === c.id && 'rotate-90')} />
                          </button>
                        ) : <CallStatusPill status={c.status} />}
                      </td>
                      <td className={cell}>{c.minutes ? t('minutes', { count: c.minutes }) : '–'}</td>
                      <td className={cell}>{c.charge ? rupees(c.charge) : t('freeCall')}</td>
                    </tr>
                    {open === c.id ? <tr><td colSpan={4} className="bg-muted/30 px-4 py-3"><CallDetails call={c} /></td></tr> : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ContactDetailView open={lead !== null} onOpenChange={(on) => !on && setLead(null)} contactId={lead} onUpdated={() => void onChanged()} />
    </section>
  );
}

function Money({ money }: { money: CallingAnswer['money'] }) {
  const t = useTranslations('Calling');
  const format = useFormatter();
  return (
    <section aria-label={t('history')} className="space-y-3">
      <h2 className="text-base font-semibold">{t('history')}</h2>
      <ul className={cn(CARD, 'divide-y divide-border text-sm')}>
        {money.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span>{t(`kinds.${x.kind}`)}<span className="block text-xs text-muted-foreground">{format.dateTime(new Date(x.created_at), { dateStyle: 'medium' })}</span></span>
            <span className="font-medium tabular-nums">{x.amount > 0 ? '+' : ''}{rupees(x.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
