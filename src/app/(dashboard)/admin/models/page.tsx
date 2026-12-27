'use client';

import { useState } from 'react';
import { Copy, Loader2, Plus } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import type { PlatformCalling, PlatformModel } from '@/app/api/admin/calling/platform/route';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Field, HandMoneyDialog, Listen, useSend } from '@/components/calling/parts';
import { Box, Hint, Pick, Pill } from '@/components/drip/parts';
import { Part, SpendTable } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { rupees } from '@/lib/billing/spend';

/** For the platform's owner alone: who makes the voice, what it costs, under which name and price it is sold. */
export default function CallingModelsPage() {
  const t = useTranslations('Calling.platform');
  const tCalling = useTranslations('Calling');
  const format = useFormatter();
  const { data, failed, load } = useLoad<PlatformCalling>('/api/admin/calling/platform');
  const [editing, setEditing] = useState<PlatformModel | 'new' | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [numbering, setNumbering] = useState(false);
  const [filling, setFilling] = useState<{ id: string; name: string } | null>(null);
  const { busy, send } = useSend();
  if (!data) return <Waiting failed={failed} onRetry={load} />;
  const { provider, connection, models, numbers, agencies, problems } = data;

  return (
    <div className="space-y-5">
      <PageHead title={t('title')} text={t('text')}>
        <Button className="min-h-10" onClick={() => setEditing('new')}><Plus />{t('newModel')}</Button>
      </PageHead>

      <Box
        title={t('connection', { provider })}
        text={t(connection ? 'connected' : 'notConnected', { count: connection?.atOnce ?? 0 })}
        aside={<Button variant="outline" onClick={() => setConnecting(true)}>{t(connection ? 'change' : 'connect')}</Button>}
      />

      <Box title={tCalling('models')} text={t('modelsText')}>
        {models.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {models.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 p-3.5">
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p className="flex flex-wrap items-center gap-2 font-medium">{m.name}{!m.is_on ? <Pill>{t('off')}</Pill> : m.permitted ? null : <Pill tone="todo">{t('onlyYou')}</Pill>}</p>
                  <p className="text-sm text-muted-foreground">{m.about}</p>
                  <p className="text-xs text-muted-foreground">{t('behind', { provider })}</p>
                </div>
                {([['cost', m.cost], ['price', m.price], ['keep', m.price - m.cost]] as const).map(([key, value]) => (
                  <p key={key} className="min-w-16 text-sm">
                    <span className="block text-xs text-muted-foreground">{t(key)}</span>
                    <span className="font-medium tabular-nums">{value < 0 ? '−' : ''}{rupees(Math.abs(value))}</span>
                  </p>
                ))}
                {m.has_sample ? <Listen model={m.id} name={m.name} /> : null}
                <Button variant="outline" onClick={() => setEditing(m)} aria-label={t('editNamed', { name: m.name })}>{t('edit')}</Button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t('noModels')}</p>}
      </Box>

      <Box title={t('numbers')} text={t('numbersText')} aside={<Button variant="outline" onClick={() => setNumbering(true)}><Plus />{t('newNumber')}</Button>}>
        {numbers.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {numbers.map((n) => (
              <li key={n.phone} className="flex flex-wrap items-center gap-3 p-3.5">
                <span className="min-w-0 flex-1 font-medium tabular-nums">{n.phone}</span>
                <Pick
                  aria-label={t('agencyOf', { number: n.phone })}
                  disabled={busy}
                  value={n.agency_id ?? ''}
                  onChange={async (e) => {
                    await send('/api/admin/calling/platform/numbers', { phone: n.phone, connectionId: n.connection_id, agencyId: e.target.value || null }, 'PUT');
                    await load();
                  }}
                >
                  <option value="">{t('nobody')}</option>
                  {agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Pick>
                <Button
                  variant="outline"
                  disabled={busy}
                  aria-label={t('removeNamed', { number: n.phone })}
                  onClick={async () => {
                    if (!window.confirm(t('removeConfirm', { number: n.phone }))) return;
                    await send('/api/admin/calling/platform/numbers', { phone: n.phone }, 'DELETE');
                    await load();
                  }}
                >
                  {t('remove')}
                </Button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t('noNumbers')}</p>}
      </Box>

      <Part title={t('agencies')} text={t('agenciesText')}>
        <SpendTable
          head={[t('agency'), tCalling('balance'), t('minutes'), t('cost'), t('earned'), ' ']}
          empty={t('noAgencies')}
          lines={agencies.map((a) => ({
            key: a.id,
            name: a.name,
            note: a.isOurs ? t('ours') : undefined,
            cells: [
              a.isOurs ? '–' : rupees(a.balance), a.minutes, rupees(a.cost), rupees(a.earned),
              a.isOurs ? '' : <Button key="add" size="sm" variant="outline" aria-label={tCalling('handTitle', { name: a.name })} onClick={() => setFilling(a)}>{tCalling('addToBalance')}</Button>,
            ],
          }))}
        />
      </Part>

      {problems.length ? (
        <Box title={t('problems')} text={t('problemsText')}>
          <ul className="space-y-2 text-sm">
            {problems.map((p) => (
              <li key={p.id} className="wrap-break-word">
                <span className="text-muted-foreground">{format.dateTime(new Date(p.at), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}, {p.model}: </span>
                {p.reason ?? t('noWord')}
              </li>
            ))}
          </ul>
        </Box>
      ) : null}

      {editing ? <ModelDialog model={editing === 'new' ? null : editing} provider={provider} agentText={data.agentText} onClose={() => setEditing(null)} onSaved={load} /> : null}
      {connecting ? <ConnectionDialog now={connection} provider={provider} onClose={() => setConnecting(false)} onSaved={load} /> : null}
      {numbering ? <NumberDialog agencies={agencies} provider={provider} onClose={() => setNumbering(false)} onSaved={load} /> : null}
      {filling ? <HandMoneyDialog url="/api/admin/calling/platform/money" who={{ agencyId: filling.id }} name={filling.name} onClose={() => setFilling(null)} onSaved={load} /> : null}
    </div>
  );
}

const readFile = (file: File) => new Promise<string>((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => fail(reader.error);
  reader.readAsDataURL(file);
});

function ModelDialog({ model, provider, agentText, onClose, onSaved }: { model: PlatformModel | null; provider: string; agentText: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Calling.platform');
  const tCalling = useTranslations('Calling');
  const { busy, send } = useSend();
  const [f, setF] = useState({
    name: model?.name ?? '', about: model?.about ?? '', agentId: model?.agent_id ?? '', agentVersion: String(model?.agent_version ?? 1),
    cost: String(model?.cost ?? ''), price: String(model?.price ?? ''), maxMinutes: String(model?.max_minutes ?? 5),
  });
  const [permitted, setPermitted] = useState(model?.permitted ?? false);
  const [isOn, setIsOn] = useState(model?.is_on ?? true);
  const [sample, setSample] = useState<string | undefined>();
  const text = (key: keyof typeof f, props: React.ComponentProps<typeof Input> = {}) => ({
    id: `model-${key}`, className: 'h-10', required: true, value: f[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [key]: e.target.value }), ...props,
  });
  const money = { type: 'number', step: '0.01', min: 0, max: 1000 };
  const whole = { type: 'number', step: 1, min: 1 };
  const save = async () => {
    const saved = await send('/api/admin/calling/platform/models', {
      ...(model && { id: model.id }), ...f, agentVersion: Number(f.agentVersion), cost: Number(f.cost), price: Number(f.price), maxMinutes: Number(f.maxMinutes),
      permitted, isOn, sample,
    }, 'PUT');
    if (!saved) return;
    toast.success(tCalling('saved'));
    onClose();
    await onSaved();
  };
  const pickSample = async (file: File | undefined) => {
    if (!file) return setSample(undefined);
    // The same limit as in the database.
    const data = await readFile(file).catch(() => '');
    if (!/^data:audio\/(mpeg|wav|ogg|mp4);base64,/.test(data) || data.length > 1_400_000) return void toast.error(t('badSample'));
    setSample(data);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{model?.name ?? t('newModel')}</DialogTitle>
            <DialogDescription>{t('modelNote')}</DialogDescription>
          </DialogHeader>
          <Field id="model-name" label={t('name')} hint={t('nameHint')}><Input {...text('name', { maxLength: 40 })} /></Field>
          <Field id="model-about" label={t('about')}><Input {...text('about', { maxLength: 120, required: false, placeholder: t('aboutExample') })} /></Field>
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
            <Field id="model-agentId" label={t('agentId', { provider })}><Input {...text('agentId', { maxLength: 200 })} /></Field>
            <Field id="model-agentVersion" label={t('version')}><Input {...text('agentVersion', whole)} /></Field>
          </div>
          <div className="rounded-lg border border-border p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span>{t('agentText', { provider })}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(agentText).then(() => toast.success(t('copied')))}><Copy />{t('copy')}</Button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field id="model-cost" label={t('costLabel')}><Input {...text('cost', money)} /></Field>
            <Field id="model-price" label={t('priceLabel')}><Input {...text('price', { ...money, min: 0.01 })} /></Field>
            <Field id="model-maxMinutes" label={t('longest')}><Input {...text('maxMinutes', { ...whole, max: 60 })} /></Field>
          </div>
          {f.price && Number(f.price) < Number(f.cost) ? <Hint>{t('tooCheap')}</Hint> : null}
          <p className="text-xs text-muted-foreground">{t('longestHint', { provider })}</p>
          <Field id="model-sample" label={t('sample')} hint={t(model?.has_sample ? 'sampleThere' : 'sampleHint')}>
            <Input id="model-sample" type="file" accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4" className="h-10 pt-2" onChange={(e) => void pickSample(e.target.files?.[0])} />
          </Field>
          <label className="flex items-start gap-2.5 text-sm">
            <Checkbox className="mt-0.5" checked={permitted} onCheckedChange={(on) => setPermitted(on === true)} />
            <span>{t('permitted', { provider })}<span className="block text-xs text-muted-foreground">{t('permittedHint')}</span></span>
          </label>
          <label className="flex min-h-10 items-center justify-between gap-3 text-sm font-medium">{t('isOn')}<Switch checked={isOn} onCheckedChange={setIsOn} /></label>
          <DialogFooter><Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{tCalling('save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConnectionDialog({ now, provider, onClose, onSaved }: { now: PlatformCalling['connection']; provider: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Calling.platform');
  const tCalling = useTranslations('Calling');
  const { busy, send } = useSend();
  const [f, setF] = useState({ orgId: now?.orgId ?? '', workspaceId: now?.workspaceId ?? '', apiKey: '', atOnce: String(now?.atOnce ?? 4) });
  const field = (key: keyof typeof f) => ({ id: `link-${key}`, className: 'h-10', value: f[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [key]: e.target.value }) });
  const save = async () => {
    if (!(await send('/api/admin/calling/platform', { ...f, atOnce: Number(f.atOnce) }, 'PUT'))) return;
    onClose();
    await onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t('connection', { provider })}</DialogTitle>
            <DialogDescription>{t('connectionNote', { provider })}</DialogDescription>
          </DialogHeader>
          <Field id="link-orgId" label={t('org')}><Input {...field('orgId')} required /></Field>
          <Field id="link-workspaceId" label={t('workspace')}><Input {...field('workspaceId')} required /></Field>
          <Field id="link-apiKey" label={t('key')} hint={now ? t('keyKept') : undefined}><Input {...field('apiKey')} type="password" autoComplete="off" required={!now} /></Field>
          <Field id="link-atOnce" label={t('atOnce')} hint={t('atOnceHint', { provider })}><Input {...field('atOnce')} type="number" required min={1} max={1000} step={1} /></Field>
          <DialogFooter><Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{tCalling('save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NumberDialog({ agencies, provider, onClose, onSaved }: { agencies: PlatformCalling['agencies']; provider: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Calling.platform');
  const tCalling = useTranslations('Calling');
  const { busy, send } = useSend();
  const [phone, setPhone] = useState('+91');
  const [connectionId, setConnectionId] = useState('');
  const [agencyId, setAgencyId] = useState(agencies.find((a) => a.isOurs)?.id ?? '');
  const save = async () => {
    if (!(await send('/api/admin/calling/platform/numbers', { phone, connectionId, agencyId: agencyId || null }, 'PUT'))) return;
    onClose();
    await onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t('newNumber')}</DialogTitle>
            <DialogDescription>{t('numberNote', { provider })}</DialogDescription>
          </DialogHeader>
          <Field id="number-phone" label={t('number')}><Input id="number-phone" className="h-10" type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field id="number-connection" label={t('connectionId', { provider })}><Input id="number-connection" className="h-10" required maxLength={200} value={connectionId} onChange={(e) => setConnectionId(e.target.value)} /></Field>
          <Field id="number-agency" label={t('agency')}>
            <Pick id="number-agency" className="h-10 w-full" value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
              <option value="">{t('nobody')}</option>
              {agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Pick>
          </Field>
          <DialogFooter><Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{tCalling('save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
