'use client';

import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Field, useSend } from '@/components/calling/parts';
import { Box, Pick, Pill } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { KeyRow, KeysAndModels as Data, ModelRow } from '@/lib/ai/model-admin';
import { choiceFromConfig, configFromChoice, type AiProviderChoice } from '@/lib/ai/presets';
import { listPrice } from '@/lib/billing/prices';
import { rupees } from '@/lib/billing/spend';

const CHOICES: AiProviderChoice[] = ['gemini', 'openrouter', 'openai', 'anthropic', 'openai_compatible'];
const RATES = ['cost_read', 'cost_wrote', 'price_read', 'price_wrote'] as const;
/** A usual reply reads about this much and writes a little. */
const REPLY = { read: 3000, wrote: 150 };
/** Rates are for a million tokens. */
const thousandReplies = (read: number, wrote: number) => (read * REPLY.read + wrote * REPLY.wrote) / 1000;

/** The keys and models of the platform, with rates, or of one agency, without. */
export function KeysAndModels({ url, data, rates, load }: { url: string; data: Data; rates: boolean; load: () => Promise<void> }) {
  const t = useTranslations('AiModels');
  const { busy, send } = useSend();
  const [key, setKey] = useState<KeyRow | 'new' | null>(null);
  const [model, setModel] = useState<ModelRow | 'new' | null>(null);
  const runsOn = (id: string) => data.keys.find((k) => k.id === id)?.name ?? '';
  const remove = async (what: { key: string } | { model: string }, name: string) => {
    if (!window.confirm(t('removeConfirm', { name }))) return;
    if (await send(url, what, 'DELETE')) await load();
  };
  return (
    <>
      <Box
        title={t('models')}
        text={t(rates ? 'modelsText' : 'ownModelsText')}
        aside={<Button className="min-h-10" disabled={!data.keys.length} onClick={() => setModel('new')}><Plus />{t('newModel')}</Button>}
      >
        {data.models.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {data.models.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 p-3.5">
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {m.name}
                    {m.is_on ? null : <Pill>{t('off')}</Pill>}
                    {m.is_examiner ? <Pill tone="good">{t('examiner')}</Pill> : null}
                  </p>
                  {m.about ? <p className="text-sm text-muted-foreground">{m.about}</p> : null}
                  <p className="text-xs break-all text-muted-foreground">{t('runsOn', { model: m.model, key: runsOn(m.key_id) })}. {t('usedBy', { count: m.used })}</p>
                </div>
                {rates ? (
                  <>
                    <Rate label={t('cost')} read={m.cost_read} wrote={m.cost_wrote} />
                    <Rate label={t('charge')} read={m.price_read} wrote={m.price_wrote} />
                    <p className="min-w-36 text-sm">
                      <span className="block text-xs text-muted-foreground">{t('keep')}</span>
                      <span className="font-medium tabular-nums">{signed(thousandReplies(m.price_read - m.cost_read, m.price_wrote - m.cost_wrote))}</span>
                    </p>
                  </>
                ) : null}
                <span className="flex gap-2">
                  <Button variant="outline" onClick={() => setModel(m)} aria-label={t('editNamed', { name: m.name })}>{t('edit')}</Button>
                  <Button variant="outline" disabled={busy} onClick={() => void remove({ model: m.id }, m.name)} aria-label={t('removeNamed', { name: m.name })}>{t('remove')}</Button>
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t(data.keys.length ? 'noModels' : 'keyFirst')}</p>}
      </Box>

      <Box title={t('keys')} text={t(rates ? 'keysText' : 'ownKeysText')} aside={<Button variant="outline" className="min-h-10" onClick={() => setKey('new')}><Plus />{t('newKey')}</Button>}>
        {data.keys.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {data.keys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-3 p-3.5">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{k.name}</span>
                  <span className="block text-xs text-muted-foreground">{t(`companies.${choiceFromConfig(k.provider, k.base_url)}`)}</span>
                </span>
                <Button variant="outline" onClick={() => setKey(k)} aria-label={t('editNamed', { name: k.name })}>{t('edit')}</Button>
                <Button variant="outline" disabled={busy} onClick={() => void remove({ key: k.id }, k.name)} aria-label={t('removeNamed', { name: k.name })}>{t('remove')}</Button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t('noKeys')}</p>}
      </Box>
      {key ? <KeyDialog url={url} now={key === 'new' ? null : key} onClose={() => setKey(null)} onSaved={load} /> : null}
      {model ? <ModelDialog url={url} now={model === 'new' ? null : model} keys={data.keys} rates={rates} onClose={() => setModel(null)} onSaved={load} /> : null}
    </>
  );
}

const signed = (n: number) => `${n < 0 ? '−' : ''}${rupees(Math.abs(n))}`;

function Rate({ label, read, wrote }: { label: string; read: number; wrote: number }) {
  const t = useTranslations('AiModels');
  return (
    <p className="min-w-36 text-sm">
      <span className="block text-xs text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{rupees(read)} / {rupees(wrote)}</span>
      <span className="block text-xs text-muted-foreground">{t('readWrote')}</span>
    </p>
  );
}

function KeyDialog({ url, now, onClose, onSaved }: { url: string; now: KeyRow | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('AiModels');
  const tCalling = useTranslations('Calling');
  const { busy, send } = useSend();
  const [name, setName] = useState(now?.name ?? '');
  const [company, setCompany] = useState<AiProviderChoice>(now ? choiceFromConfig(now.provider, now.base_url) : 'gemini');
  const [baseUrl, setBaseUrl] = useState(now?.base_url ?? '');
  const [secret, setSecret] = useState('');
  const save = async () => {
    const saved = await send(url, { key: { ...(now && { id: now.id }), name, api_key: secret, ...configFromChoice(company, baseUrl) } }, 'PUT');
    if (!saved) return;
    toast.success(tCalling('saved'));
    onClose();
    await onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{now?.name ?? t('newKey')}</DialogTitle>
            <DialogDescription>{t('keyNote')}</DialogDescription>
          </DialogHeader>
          <Field id="key-name" label={t('keyName')}><Input id="key-name" className="h-10" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field id="key-company" label={t('company')}>
            <Pick id="key-company" className="h-10 w-full" value={company} onChange={(e) => setCompany(e.target.value as AiProviderChoice)}>
              {CHOICES.map((c) => <option key={c} value={c}>{t(`companies.${c}`)}</option>)}
            </Pick>
          </Field>
          {company === 'openai_compatible' ? (
            <Field id="key-url" label={t('address')}><Input id="key-url" type="url" className="h-10" required value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} /></Field>
          ) : null}
          <Field id="key-secret" label={t('apiKey')} hint={now ? t('keyKept') : undefined}>
            <Input id="key-secret" type="password" autoComplete="off" className="h-10" required={!now} value={secret} onChange={(e) => setSecret(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{tCalling('cancel')}</Button>
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}{t('checkAndSave')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ModelDialog({ url, now, keys, rates, onClose, onSaved }: { url: string; now: ModelRow | null; keys: KeyRow[]; rates: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('AiModels');
  const tCalling = useTranslations('Calling');
  const { busy, send } = useSend();
  const [f, setF] = useState({
    name: now?.name ?? '', about: now?.about ?? '', model: now?.model ?? '',
    cost_read: String(now?.cost_read ?? ''), cost_wrote: String(now?.cost_wrote ?? ''), price_read: String(now?.price_read ?? ''), price_wrote: String(now?.price_wrote ?? ''),
  });
  const [keyId, setKeyId] = useState(now?.key_id ?? keys[0].id);
  const [isOn, setIsOn] = useState(now?.is_on ?? true);
  const [examiner, setExaminer] = useState(now?.is_examiner ?? false);
  const [found, setFound] = useState<string[] | null>(null);
  const text = (key: keyof typeof f, props: React.ComponentProps<typeof Input> = {}) => ({
    id: `model-${key}`, className: 'h-10', value: f[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [key]: e.target.value }), ...props,
  });
  const pickModel = (model: string) => {
    const known = rates ? listPrice(model) : null;
    setF({ ...f, model, ...(known && !f.cost_read && !f.cost_wrote && { cost_read: known.read.toFixed(2), cost_wrote: known.wrote.toFixed(2) }) });
  };
  const find = async () => {
    const answer = await send(url, { id: keyId });
    if (answer) setFound((answer as { models?: string[] }).models ?? []);
  };
  const n = Object.fromEntries(RATES.map((k) => [k, Number(f[k])])) as Record<(typeof RATES)[number], number>;
  const save = async () => {
    const saved = await send(url, { model: { ...(now && { id: now.id }), key_id: keyId, name: f.name, about: f.about, model: f.model, ...(rates && n), is_on: isOn, is_examiner: examiner } }, 'PUT');
    if (!saved) return;
    toast.success(tCalling('saved'));
    onClose();
    await onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{now?.name ?? t('newModel')}</DialogTitle>
            <DialogDescription>{t('modelNote')}</DialogDescription>
          </DialogHeader>
          <Field id="model-name" label={t('name')} hint={t(rates ? 'nameHint' : 'ownNameHint')}><Input {...text('name', { required: true, maxLength: 40 })} /></Field>
          <Field id="model-about" label={t('about')}><Input {...text('about', { maxLength: 120, placeholder: t('aboutExample') })} /></Field>
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <Field id="model-key" label={t('key')}>
              <Pick id="model-key" className="h-10 w-full" value={keyId} onChange={(e) => { setKeyId(e.target.value); setFound(null); }}>
                {keys.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
              </Pick>
            </Field>
            <Field id="model-model" label={t('model')}>
              <div className="flex gap-2">
                <Input {...text('model', { required: true, maxLength: 200, list: 'model-list', onChange: (e) => pickModel(e.target.value) })} />
                <Button type="button" variant="outline" className="h-10" disabled={busy} onClick={() => void find()}>{t('find')}</Button>
              </div>
              <datalist id="model-list">{found?.map((m) => <option key={m} value={m} />)}</datalist>
            </Field>
          </div>
          {found ? <p className="text-xs text-muted-foreground">{t('found', { count: found.length })}</p> : null}
          {rates ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('rates')}</legend>
              <div className="grid grid-cols-2 gap-3">
                {RATES.map((key) => (
                  <Field key={key} id={`model-${key}`} label={t(`rate.${key}`)}><Input {...text(key, { required: true, type: 'number', step: '0.01', min: 0, max: 1_000_000 })} /></Field>
                ))}
              </div>
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {t('example', { charge: rupees(thousandReplies(n.price_read, n.price_wrote)), keep: signed(thousandReplies(n.price_read - n.cost_read, n.price_wrote - n.cost_wrote)) })}
              </p>
              {n.price_read < n.cost_read || n.price_wrote < n.cost_wrote ? <p className="text-xs text-amber-700 dark:text-amber-300">{t('tooCheap')}</p> : null}
            </fieldset>
          ) : null}
          <Tick checked={isOn} onChange={setIsOn} label={t('isOn')} hint={now?.used ? t('offNote', { count: now.used }) : undefined} />
          <Tick checked={examiner} onChange={setExaminer} label={t(rates ? 'isExaminer' : 'isExaminerExam')} hint={t(rates ? 'examinerHint' : 'examinerExamHint')} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{tCalling('cancel')}</Button>
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}{t('checkAndSave')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Tick({ checked, onChange, label, hint }: { checked: boolean; onChange: (on: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(on) => onChange(on === true)} />
      <span>{label}{hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}</span>
    </label>
  );
}
