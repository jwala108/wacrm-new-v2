'use client';

import { useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Copy, Loader2, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Field } from '@/components/calling/parts';
import { Box, Pick, Pill } from '@/components/drip/parts';
import { LIST, SwitchRow, useCall } from '@/components/exam/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Segments } from '@/components/ui/segments';
import { Textarea } from '@/components/ui/textarea';
import { useView } from '@/hooks/use-view';
import { sellerComplete } from '@/lib/store/bill';
import { toPaise } from '@/lib/store/money';
import { STATES } from '@/lib/store/states';
import type { StoreState } from '@/lib/store/state';
import { READY_MESSAGES, STORE_TEMPLATES, type ReadyMessage } from '@/lib/store/templates';
import type { ItemKind, StoreKind, StoreSettings, StoreStep } from '@/lib/store/types';
import { MoneyInput, STORE, typed } from './parts';

type Save = (change: Partial<StoreSettings>) => Promise<boolean>;
type Settings = NonNullable<StoreState['settings']>;

export function StoreSettingsForm({ state, onSaved }: { state: StoreState; onSaved: () => Promise<void> }) {
  const t = useTranslations('Store.settings');
  const { busy, call } = useCall();
  const { features } = useView();
  const s = state.settings!;
  const save: Save = async (change) => {
    if (!(await call(STORE, 'PATCH', change))) return false;
    await onSaved();
    toast.success(t('saved'));
    return true;
  };
  const kinds: ItemKind[] = s.kind === 'both' ? ['service', 'product'] : [s.kind === 'services' ? 'service' : 'product'];
  return (
    <div className="max-w-3xl space-y-6">
      <Box title={t('kind.title')} text={t('kind.text')}>
        <Segments label={t('kind.title')} value={s.kind} disabled={busy} options={(['services', 'products', 'both'] as const).map((value: StoreKind) => ({ value, label: t(`kind.${value}`) }))} onPick={(kind) => void save({ kind })} />
      </Box>
      {kinds.map((kind) => {
        const steps = state.steps.filter((x) => x.kind === kind);
        // Starts again from what is saved when a step came or went: a new one has its id only then.
        return <Steps key={steps.map((x) => x.id).sort().join()} kind={kind} steps={steps} both={s.kind === 'both'} onSaved={onSaved} />;
      })}
      {features.has('store_payments') ? <PaymentBox settings={s} busy={busy} save={save} /> : null}
      {features.has('store_documents') ? <DocumentsBox settings={s} busy={busy} save={save} /> : null}
      <Box title={t('ai.title')}>
        <ul className={LIST}><SwitchRow id="store-ai" label={t('ai.label')} hint={t('ai.hint')} checked={s.ai_sells} disabled={busy} onChange={(ai_sells) => void save({ ai_sells })} /></ul>
      </Box>
      <Templates state={state} onSaved={onSaved} />
      {s.kind !== 'services' ? <Catalog settings={s} feed={state.feed} busy={busy} save={save} /> : null}
    </div>
  );
}

const days = (text: string) => {
  const list = text.split(/[,\s]+/).filter(Boolean).map(Number);
  return list.length <= 5 && list.every((d) => Number.isInteger(d) && d >= 1 && d <= 60) ? list : null;
};

function SaveButton({ busy }: { busy: boolean }) {
  const t = useTranslations('Store.settings');
  return <div className="flex justify-end"><Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}{t('save')}</Button></div>;
}

function PaymentBox({ settings: s, busy, save }: { settings: Settings; busy: boolean; save: Save }) {
  const t = useTranslations('Store.settings.payment');
  const [configuration, setConfiguration] = useState(s.configuration ?? '');
  const [seller, setSeller] = useState(s.seller);
  const [delivery, setDelivery] = useState(s.delivery_paise ? typed(s.delivery_paise) : '');
  const [remind, setRemind] = useState(s.pay_days.join(', '));
  const ready = configuration.trim() !== '' && sellerComplete(seller);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const delivery_paise = toPaise(delivery || 0);
    const pay_days = days(remind);
    if (delivery_paise === null || !pay_days) return void toast.error(t(pay_days ? 'deliveryWrong' : 'daysWrong'));
    void save({ configuration, seller, delivery_paise, pay_days, ...(ready ? {} : { payment_on: false }) });
  };
  const field = (key: keyof typeof seller, more: object = {}) => (
    <Field id={`seller-${key}`} label={t(`seller.${key}`)}>
      <Input id={`seller-${key}`} className="h-10" maxLength={100} value={seller[key] ?? ''} onChange={(e) => setSeller({ ...seller, [key]: e.target.value })} {...more} />
    </Field>
  );
  const saved = Boolean(s.configuration) && sellerComplete(s.seller);
  return (
    <Box title={t('title')} text={t('text')}>
      <ul className={LIST}>
        <SwitchRow id="store-pay" label={t('on')} hint={t(saved ? 'onHint' : 'onFirst')} checked={s.payment_on} disabled={busy || (!s.payment_on && !saved)} onChange={(payment_on) => void save({ payment_on })} />
      </ul>
      {s.payment_on ? s.payment_problem ? <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{t('problem', { status: s.payment_problem })}</p> : <p className="text-sm text-emerald-700 dark:text-emerald-300">{t('fine')}</p> : null}
      <details open={!saved} className="text-sm">
        <summary className="cursor-pointer font-medium">{t('how')}</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">{(['one', 'two', 'three', 'four'] as const).map((n) => <li key={n}>{t(`steps.${n}`)}</li>)}</ol>
      </details>
      <form className="space-y-4" onSubmit={submit}>
        <Field id="pay-configuration" label={t('configuration')} hint={t('configurationHint')}><Input id="pay-configuration" className="h-10" maxLength={60} value={configuration} onChange={(e) => setConfiguration(e.target.value)} /></Field>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t('sellerTitle')}</legend>
          <p className="text-xs text-muted-foreground">{t('sellerHint')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('name')}{field('city')}{field('address_line1')}{field('address_line2')}
            <Field id="seller-state" label={t('seller.zone_code')}>
              <Pick id="seller-state" className="h-10 w-full" value={seller.zone_code ?? ''} onChange={(e) => setSeller({ ...seller, zone_code: e.target.value || undefined })}>
                <option value="" />
                {STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </Pick>
            </Field>
            {field('postal_code', { inputMode: 'numeric', pattern: '[0-9]{6}', maxLength: 6 })}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          {s.kind !== 'services' ? <Field id="pay-delivery" label={t('delivery')} hint={t('deliveryHint')}><MoneyInput id="pay-delivery" value={delivery} onChange={(e) => setDelivery(e.target.value)} /></Field> : null}
          <Field id="pay-days" label={t('days')} hint={t('daysHint')}><Input id="pay-days" className="h-10" value={remind} onChange={(e) => setRemind(e.target.value)} /></Field>
        </div>
        <SaveButton busy={busy} />
      </form>
    </Box>
  );
}

function DocumentsBox({ settings: s, busy, save }: { settings: Settings; busy: boolean; save: Save }) {
  const t = useTranslations('Store.settings.documents');
  const [remind, setRemind] = useState(s.document_days.join(', '));
  const [keep, setKeep] = useState(String(s.delete_after_days));
  return (
    <Box title={t('title')} text={t('text')}>
      <ul className={LIST}><SwitchRow id="store-documents" label={t('on')} hint={t('onHint')} checked={s.documents_on} disabled={busy} onChange={(documents_on) => void save({ documents_on })} /></ul>
      {s.documents_on ? (
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          const document_days = days(remind);
          if (!document_days) return void toast.error(t('daysWrong'));
          void save({ document_days, delete_after_days: Number(keep) });
        }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="doc-days" label={t('days')} hint={t('daysHint')}><Input id="doc-days" className="h-10" value={remind} onChange={(e) => setRemind(e.target.value)} /></Field>
            <Field id="doc-keep" label={t('keep')} hint={t('keepHint')}><Input id="doc-keep" type="number" min={0} max={3650} required className="h-10" value={keep} onChange={(e) => setKeep(e.target.value)} /></Field>
          </div>
          <SaveButton busy={busy} />
        </form>
      ) : null}
    </Box>
  );
}

type TypedStep = Omit<StoreStep, 'id' | 'position'> & { id?: string; key: string };
const BLANKS = ['name', 'number', 'items', 'total', 'documents', 'link'] as const;

function Steps({ kind, steps, both, onSaved }: { kind: ItemKind; steps: StoreStep[]; both: boolean; onSaved: () => Promise<void> }) {
  const t = useTranslations('Store.settings.steps');
  const { busy, call } = useCall();
  const [list, setList] = useState<TypedStep[]>(steps.map((s) => ({ ...s, key: s.id })));
  const [open, setOpen] = useState<string | null>(null);
  const set = (key: string, change: Partial<TypedStep>) => setList(list.map((s) => (s.key === key ? { ...s, ...change } : change.asks_documents ? { ...s, asks_documents: false } : s)));
  const swap = (i: number, by: number) => {
    const next = [...list];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setList(next);
  };
  const save = async () => {
    if (list[0]?.is_done || !list.some((s) => s.is_done)) return void toast.error(t('endWrong'));
    if (list.some((s) => !s.name.trim())) return void toast.error(t('nameWrong'));
    if (!(await call(STORE, 'PUT', { kind, steps: list }))) return;
    await onSaved();
    toast.success(t('saved'));
  };
  return (
    <Box title={t(both ? (kind === 'service' ? 'titleService' : 'titleProduct') : 'title')} text={t('text')}>
      <ol className={LIST}>
        {list.map((s, i) => (
          <li key={s.key} className="p-3.5">
            <div className="flex items-center gap-2">
              <button type="button" aria-expanded={open === s.key} className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === s.key ? null : s.key)}>
                <span className="block font-medium">{i + 1}. {s.name || t('unnamed')}</span>
                <span className="block truncate text-[13px] text-muted-foreground">{s.message_on && s.message ? s.message : t('noMessage')}</span>
              </button>
              {s.is_done ? <Pill tone="good">{t('ends')}</Pill> : null}
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t('up', { name: s.name })} disabled={i === 0} onClick={() => swap(i, -1)}><ArrowUp /></Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t('down', { name: s.name })} disabled={i === list.length - 1} onClick={() => swap(i, 1)}><ArrowDown /></Button>
            </div>
            {open === s.key ? (
              <div className="mt-3 space-y-3">
                <Field id={`name-${s.key}`} label={t('name')}><Input id={`name-${s.key}`} className="h-10" maxLength={40} value={s.name} onChange={(e) => set(s.key, { name: e.target.value })} /></Field>
                <label className="flex items-center gap-2.5"><Checkbox checked={s.message_on} onCheckedChange={(on) => set(s.key, { message_on: on === true })} />{t('messageOn')}</label>
                {s.message_on ? (
                  <Field id={`text-${s.key}`} label={t('message')}>
                    <Textarea id={`text-${s.key}`} rows={3} maxLength={700} value={s.message} onChange={(e) => set(s.key, { message: e.target.value })} />
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{t('putIn')}
                      {BLANKS.map((b) => <button key={b} type="button" className="rounded-md bg-muted px-2 py-1 hover:text-foreground" onClick={() => set(s.key, { message: `${s.message}${s.message && !s.message.endsWith(' ') ? ' ' : ''}{${b}}` })}>{t(`blanks.${b}`)}</button>)}
                    </div>
                  </Field>
                ) : null}
                <Field id={`status-${s.key}`} label={t('billShows')}>
                  <Pick id={`status-${s.key}`} className="h-10 w-full" value={s.wa_status} onChange={(e) => set(s.key, { wa_status: e.target.value as StoreStep['wa_status'] })}>
                    {(['processing', 'shipped', 'completed'] as const).map((v) => <option key={v} value={v}>{t(`shows.${v}`)}</option>)}
                  </Pick>
                </Field>
                <label className="flex items-center gap-2.5"><Checkbox checked={s.asks_documents} onCheckedChange={(on) => set(s.key, { asks_documents: on === true })} />{t('asksDocuments')}</label>
                <label className="flex items-center gap-2.5"><Checkbox checked={s.is_done} onCheckedChange={(on) => set(s.key, { is_done: on === true })} />{t('isDone')}</label>
                {list.length > 2 ? <Button type="button" variant="outline" size="sm" onClick={() => setList(list.filter((x) => x.key !== s.key))}><Trash2 />{t('remove')}</Button> : null}
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap justify-between gap-2">
        {list.length < 12 ? (
          <Button type="button" variant="outline" onClick={() => {
            const key = crypto.randomUUID();
            setList([...list, { key, kind, name: '', message: '', message_on: true, wa_status: 'processing', asks_documents: false, is_done: false }]);
            setOpen(key);
          }}><Plus />{t('add')}</Button>
        ) : <span />}
        <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? <Loader2 className="animate-spin" /> : null}{t('save')}</Button>
      </div>
    </Box>
  );
}

/** WhatsApp takes only approved messages once a customer was quiet for 24 hours. */
function Templates({ state, onSaved }: { state: StoreState; onSaved: () => Promise<void> }) {
  const t = useTranslations('Store.settings.templates');
  const { busy, call } = useCall();
  const make = async (key: ReadyMessage) => {
    const { body, samples } = READY_MESSAGES[key];
    if (!(await call('/api/whatsapp/templates/submit', 'POST', { name: STORE_TEMPLATES[key], category: 'Utility', language: 'en', body_text: body, sample_values: { body: samples } }))) return;
    toast.success(t('sent'));
    await onSaved();
  };
  return (
    <Box title={t('title')} text={t('text')}>
      <ul className={LIST}>
        {(Object.keys(STORE_TEMPLATES) as ReadyMessage[]).map((key) => {
          const status = state.templates[STORE_TEMPLATES[key]];
          return (
            <li key={key} className="flex flex-wrap items-center gap-3 p-3.5">
              <span className="min-w-0 flex-[1_1_14rem]"><span className="block font-medium">{t(`names.${key}`)}</span><span className="block text-[13px] text-muted-foreground">{READY_MESSAGES[key].body}</span></span>
              {status && status !== 'DRAFT' ? <Pill tone={status === 'APPROVED' ? 'good' : 'todo'}>{t.has(`status.${status as 'APPROVED'}`) ? t(`status.${status as 'APPROVED'}`) : status}</Pill>
                : <Button variant="outline" size="sm" disabled={busy} onClick={() => void make(key)}>{t('make')}</Button>}
            </li>
          );
        })}
      </ul>
    </Box>
  );
}

function Catalog({ settings: s, feed, busy, save }: { settings: Settings; feed: string | null; busy: boolean; save: Save }) {
  const t = useTranslations('Store.settings.catalog');
  const [id, setId] = useState(s.catalog_id ?? '');
  return (
    <Box title={t('title')} text={t('text')}>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">{(['one', 'two', 'three'] as const).map((n) => <li key={n}>{t(`steps.${n}`)}</li>)}</ol>
      {feed ? (
        <Field id="feed" label={t('feed')} hint={t('feedHint')}>
          <div className="flex gap-2">
            <Input id="feed" readOnly className="h-10" value={feed} onFocus={(e) => e.target.select()} />
            <Button type="button" variant="outline" className="h-10" onClick={() => void navigator.clipboard.writeText(feed).then(() => toast.success(t('copied')))}><Copy />{t('copy')}</Button>
          </div>
        </Field>
      ) : null}
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save({ catalog_id: id }); }}>
        <Field id="catalog" label={t('id')} hint={t('idHint')}><Input id="catalog" inputMode="numeric" pattern="[0-9]{5,30}" className="h-10" value={id} onChange={(e) => setId(e.target.value.trim())} /></Field>
        <SaveButton busy={busy} />
      </form>
    </Box>
  );
}
