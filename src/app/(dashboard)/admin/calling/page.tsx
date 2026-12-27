'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import type { AgencyCalling } from '@/app/api/admin/calling/route';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { HandMoneyDialog, Listen, RechargeDialog, useSend } from '@/components/calling/parts';
import { Box, Hint, Pick } from '@/components/drip/parts';
import { Figures, Part, SpendTable } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { rupees } from '@/lib/billing/spend';

/** What the agency sells: models at its own price, numbers and balances of its clients. */
export default function AgencyCallingPage() {
  const t = useTranslations('Calling.agency');
  const tCalling = useTranslations('Calling');
  const { data, failed, load } = useLoad<AgencyCalling>('/api/admin/calling');
  const { busy, send } = useSend();
  const paid = useSearchParams().get('paid');
  const [paying, setPaying] = useState(false);
  const [filling, setFilling] = useState<{ accountId: string; name: string } | null>(null);
  if (!data) return <Waiting failed={failed} onRetry={load} />;
  const { models, clients, numbers, wallet } = data;
  const sum = (key: 'minutes' | 'paid' | 'youPaid') => clients.reduce((n, c) => n + c[key], 0);

  return (
    <div className="space-y-5">
      <PageHead title={tCalling('title')} text={t('text')}>
        {wallet && data.canPay ? <Button className="min-h-10" onClick={() => setPaying(true)}>{tCalling('addMoney')}</Button> : null}
      </PageHead>
      {paid ? <p className="text-sm text-emerald-700 dark:text-emerald-300">{tCalling('paid')}</p> : null}
      <Figures
        items={[
          ...(wallet ? [{ label: t('yourBalance'), value: rupees(wallet.balance), note: data.canPay ? undefined : t('askPlatform') }] : []),
          { label: t('minutesMonth'), value: sum('minutes') },
          { label: t('clientsPaid'), value: rupees(sum('paid')) },
          ...(wallet ? [{ label: t('youKeep'), value: rupees(sum('paid') - sum('youPaid')) }] : []),
        ]}
      />
      {wallet && !wallet.balance && models.length ? <Hint>{t('emptyBalance')}</Hint> : null}

      <Box title={tCalling('models')} text={t('modelsText')}>
        {models.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {/* The key: after a save the row shows what the server kept. */}
            {models.map((m) => <ModelRow key={`${m.id} ${m.price} ${m.isOn} ${m.youPay}`} model={m} pays={!!wallet} onSaved={load} />)}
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
          head={[t('client'), tCalling('balance'), t('minutesMonth'), t('paidMonth'), ' ']}
          empty={t('noClients')}
          lines={clients.map((c) => ({
            key: c.accountId,
            name: c.name,
            cells: [
              rupees(c.balance), c.minutes, rupees(c.paid),
              <Button key="add" size="sm" variant="outline" aria-label={tCalling('handTitle', { name: c.name })} onClick={() => setFilling(c)}>{tCalling('addToBalance')}</Button>,
            ],
          }))}
        />
      </Part>
      {paying ? <RechargeDialog url="/api/admin/calling/recharge" onClose={() => setPaying(false)} /> : null}
      {filling ? <HandMoneyDialog url="/api/admin/calling/money" who={{ accountId: filling.accountId }} name={filling.name} onClose={() => setFilling(null)} onSaved={load} /> : null}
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
