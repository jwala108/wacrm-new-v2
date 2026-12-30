'use client';

import { useTranslations } from 'next-intl';

import type { PlatformAi } from '@/app/api/admin/ai/platform/route';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { KeysAndModels } from '@/components/ai-models/keys-and-models';
import { useSend } from '@/components/calling/parts';
import { Box, Pick } from '@/components/drip/parts';
import { BillsTable } from '@/components/settings/billing/bills';
import { Part, SpendTable } from '@/components/settings/billing/parts';
import { Switch } from '@/components/ui/switch';
import { rupees } from '@/lib/billing/spend';

const URL = '/api/admin/ai/platform';
const DAYS = [3, 7, 15, 30];

/** For the platform's owner alone: who makes a model, what it costs, under which name and rate it is sold. */
export default function AiModelsPage() {
  const t = useTranslations('AiModels');
  const { data, failed, load } = useLoad<PlatformAi>(URL);
  const { busy, send } = useSend();
  if (!data) return <Waiting failed={failed} onRetry={load} />;
  const { settings, agencies, bills } = data;
  const put = async (body: unknown) => {
    await send(URL, body, 'PUT');
    await load();
  };
  const others = agencies.filter((a) => !a.isOurs);
  return (
    <div className="space-y-5">
      <PageHead title={t('title')} text={t('text')} />
      <KeysAndModels url={URL} data={data} rates load={load} />

      <Box title={t('rules')}>
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          <li className="flex items-center gap-4 p-3.5">
            <label htmlFor="own-keys" className="min-w-0 flex-1">
              <span className="block font-medium">{t('ownKeys')}</span>
              <span className="block text-xs text-muted-foreground">{t('ownKeysHint')}</span>
            </label>
            <Switch id="own-keys" disabled={busy} checked={settings.own_keys} onCheckedChange={(own_keys) => {
              if (!own_keys && agencies.some((a) => a.uses_own) && !window.confirm(t('closeAllConfirm'))) return;
              void put({ settings: { ...settings, own_keys } });
            }} />
          </li>
          <li className="flex flex-wrap items-center gap-4 p-3.5">
            <label htmlFor="stop-after" className="min-w-0 flex-[1_1_16rem]">
              <span className="block font-medium">{t('stopAfter')}</span>
              <span className="block text-xs text-muted-foreground">{t('stopAfterHint')}</span>
            </label>
            <Pick id="stop-after" disabled={busy} value={settings.stop_after_days ?? ''} onChange={(e) => void put({ settings: { ...settings, stop_after_days: e.target.value ? Number(e.target.value) : null } })}>
              <option value="">{t('never')}</option>
              {DAYS.map((days) => <option key={days} value={days}>{t('days', { count: days })}</option>)}
            </Pick>
          </li>
        </ul>
      </Box>

      <Part title={t('agencies')} text={t('agenciesText')}>
        <SpendTable
          head={[t('agency'), t('ownKey'), t('yourCost'), t('chatbot'), t('kept'), t('calling')]}
          empty={t('noAgencies')}
          lines={agencies.map((a) => ({
            key: a.id,
            name: a.name,
            note: a.isOurs ? t('ours') : t('clients', { count: a.clients }),
            cells: [
              a.isOurs ? '–' : (
                <span key="own" className="inline-flex items-center gap-2">
                  {a.uses_own ? <span className="text-xs text-muted-foreground">{t('inUse')}</span> : null}
                  <Switch aria-label={t('ownKeyNamed', { name: a.name })} disabled={busy || !settings.own_keys} checked={a.own_key && settings.own_keys} onCheckedChange={(own_key) => {
                    if (!own_key && a.uses_own && !window.confirm(t('closeConfirm', { name: a.name }))) return;
                    void put({ agency: { id: a.id, own_key } });
                  }} />
                </span>
              ),
              rupees(a.cost), rupees(a.charge), a.charge < a.cost ? `−${rupees(a.cost - a.charge)}` : rupees(a.charge - a.cost), rupees(a.calling),
            ],
          }))}
        />
      </Part>

      {others.length ? (
        <Part title={t('agencyBills')} text={t('agencyBillsText')}>
          <BillsTable bills={bills.map((b) => ({ ...b, name: agencies.find((a) => a.id === b.agency_id)?.name ?? '' }))} mark={{ url: URL, load }} />
        </Part>
      ) : null}
    </div>
  );
}
