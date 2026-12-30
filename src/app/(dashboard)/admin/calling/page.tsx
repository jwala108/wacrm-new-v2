'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import type { AgencyCalling } from '@/app/api/admin/calling/route';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Listen, useSend } from '@/components/calling/parts';
import { Box, Pick } from '@/components/drip/parts';
import { Figures, Part, SpendTable } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { rupees } from '@/lib/billing/spend';

/** What the agency sells: models at its own price, and the numbers of its clients. */
export default function AgencyCallingPage() {
  const t = useTranslations('Calling.agency');
  const tCalling = useTranslations('Calling');
  const { data, failed, load } = useLoad<AgencyCalling>('/api/admin/calling');
  const { busy, send } = useSend();
  if (!data) return <Waiting failed={failed} onRetry={load} />;
  const { models, clients, numbers, pays } = data;
  const sum = (key: 'minutes' | 'paid' | 'youPaid') => clients.reduce((n, c) => n + c[key], 0);

  return (
    <div className="space-y-5">
      <PageHead title={tCalling('title')} text={t('text')} />
      <Figures
        items={[
          { label: t('minutesMonth'), value: sum('minutes') },
          { label: t('clientsPaid'), value: rupees(sum('paid')) },
          ...(pays ? [{ label: t('youKeep'), value: rupees(sum('paid') - sum('youPaid')) }] : []),
        ]}
      />

      <Box title={tCalling('models')} text={t('modelsText')}>
        {models.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {/* The key: after a save the row shows what the server kept. */}
            {models.map((m) => <ModelRow key={`${m.id} ${m.price} ${m.isOn} ${m.youPay}`} model={m} pays={pays} onSaved={load} />)}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t('noModels')}</p>}
      </Box>

      <Box title={t('numbers')} text={t('numbersText')}>
        {numbers.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {numbers.map((n) => (
              <li key={n.phone} className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                <span className="font-medium tabular-nums">{n.phone}</span>
                <Pick
                  aria-label={t('clientOf', { number: n.phone })}
                  disabled={busy}
                  value={n.accountId ?? ''}
                  onChange={async (e) => {
                    await send('/api/admin/calling/numbers', { phone: n.phone, accountId: e.target.value || null }, 'PUT');
                    await load();
                  }}
                >
                  <option value="">{t('nobody')}</option>
                  {clients.map((c) => <option key={c.accountId} value={c.accountId}>{c.name}</option>)}
                </Pick>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t('noNumbers')}</p>}
      </Box>

      <Part title={t('clients')} text={t('clientsText')}>
        <SpendTable
          head={[t('client'), t('minutesMonth'), t('paidMonth')]}
          empty={t('noClients')}
          lines={clients.map((c) => ({
            key: c.accountId,
            name: c.name,
            note: c.balance ? tCalling('oldBalance', { amount: rupees(c.balance) }) : undefined,
            cells: [c.minutes, rupees(c.paid)],
          }))}
        />
      </Part>
    </div>
  );
}

function ModelRow({ model, pays, onSaved }: { model: AgencyCalling['models'][number]; pays: boolean; onSaved: () => Promise<void> }) {
  const t = useTranslations('Calling.agency');
  const tCalling = useTranslations('Calling');
  const { busy, send } = useSend();
  const [price, setPrice] = useState(String(model.price));
  const save = async (isOn: boolean, amount: number) => {
    if (await send('/api/admin/calling', { modelId: model.id, price: amount, isOn }, 'PUT')) await onSaved();
  };
  const changed = Number(price) !== model.price;
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-3 p-3.5">
      <div className="min-w-0 flex-[1_1_12rem]">
        <p className="font-medium">{model.name}</p>
        <p className="text-sm text-muted-foreground">{model.about}</p>
      </div>
      <p className="text-sm">
        <span className="block text-xs text-muted-foreground">{t(pays ? 'youPay' : 'least')}</span>
        <span className="tabular-nums">{rupees(model.youPay)}</span>
      </p>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void save(model.isOn, Number(price)); }}>
        <label className="block text-xs text-muted-foreground">
          <span className="block">{t('clientPays')}</span>
          <Input className="mt-0.5 h-9 w-24 text-sm text-foreground tabular-nums" type="number" required min={model.youPay} max={1000} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} aria-label={t('clientPaysNamed', { name: model.name })} />
        </label>
        {changed ? <Button type="submit" disabled={busy}>{tCalling('save')}</Button> : null}
      </form>
      {pays ? (
        <p className="min-w-16 text-sm">
          <span className="block text-xs text-muted-foreground">{t('youKeep')}</span>
          <span className="font-medium tabular-nums">{rupees(Math.max(Number(price) - model.youPay, 0))}</span>
        </p>
      ) : null}
      {model.hasSample ? <Listen model={model.id} name={model.name} /> : null}
      <Switch checked={model.isOn} disabled={busy} onCheckedChange={(on) => void save(on, model.price)} aria-label={t('offerNamed', { name: model.name })} />
    </li>
  );
}
