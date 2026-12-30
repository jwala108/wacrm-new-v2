'use client';

import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import type { AgencyAi } from '@/app/api/admin/ai/route';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { KeysAndModels } from '@/components/ai-models/keys-and-models';
import { useSend } from '@/components/calling/parts';
import { Box, Chip } from '@/components/drip/parts';
import { BillsTable } from '@/components/settings/billing/bills';
import { Part, SpendTable } from '@/components/settings/billing/parts';
import { rupees } from '@/lib/billing/spend';

const URL = '/api/admin/ai';

/** The AI of an agency's clients: whose key it runs on, what it costs, and the bills. */
export default function AgencyAiPage() {
  const t = useTranslations('AiModels');
  const tBills = useTranslations('Billing.bills');
  const paid = useSearchParams().get('paid');
  const { data, failed, load } = useLoad<AgencyAi>(URL);
  const { busy, send } = useSend();
  if (!data) return <Waiting failed={failed} onRetry={load} />;
  const { offered, own, own_bills: ownBills, uses_own: usesOwn, clients, bills } = data;
  const use = async (uses_own: boolean) => {
    if (uses_own === usesOwn || !window.confirm(t(uses_own ? 'toOwnConfirm' : 'toPlatformConfirm'))) return;
    await send(URL, { uses_own }, 'PUT');
    await load();
  };
  return (
    <div className="space-y-5">
      <PageHead title={t('agencyTitle')} text={t('agencyText')} />
      {paid ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{tBills('thanks')}</p> : null}

      {data.own_key || usesOwn ? (
        <Box title={t('whose')} text={t(usesOwn ? 'whoseOwn' : 'whosePlatform')}>
          <div className="flex flex-wrap gap-2">
            <Chip pressed={!usesOwn} disabled={busy} onClick={() => void use(false)}>{t('platformAi')}</Chip>
            <Chip pressed={usesOwn} disabled={busy || !own.models.some((m) => m.is_on)} onClick={() => void use(true)}>{t('ownAi')}</Chip>
          </div>
          {own.models.length ? null : <p className="text-xs text-muted-foreground">{t('ownFirst')}</p>}
        </Box>
      ) : null}

      {usesOwn ? null : (
        <Part title={t('offered')} text={t('offeredText')}>
          <SpendTable
            head={[t('model'), t('rate.read'), t('rate.wrote')]}
            empty={t('nothingOffered')}
            lines={offered.map((m) => ({ key: m.id, name: m.name, note: m.about || undefined, cells: [rupees(m.price_read), rupees(m.price_wrote)] }))}
          />
        </Part>
      )}

      {data.own_key ? <KeysAndModels url={URL} data={own} rates={false} load={load} /> : null}

      <Part title={t('clientsMonth')} text={t('clientsMonthText')}>
        <SpendTable
          head={[t('client'), t('chatbot'), t('calling'), t('total'), ...(ownBills ? [t('youPay')] : [])]}
          empty={t('noClients')}
          lines={clients.map((c) => ({ key: c.id, name: c.name, cells: [rupees(c.chatbot), rupees(c.calling), rupees(c.chatbot + c.calling), ...(ownBills ? [rupees(c.you_pay)] : [])] }))}
        />
      </Part>
      <Part title={t('clientBills')} text={t('clientBillsText')}>
        <BillsTable bills={bills} mark={{ url: URL, load }} />
      </Part>
      {ownBills ? (
        <Part title={t('yourBills')} text={t(data.can_pay ? 'yourBillsText' : 'yourBillsAsk')}>
          <BillsTable bills={ownBills} pay={data.can_pay ? { url: URL, body: (pay) => ({ pay }) } : undefined} />
        </Part>
      ) : null}
    </div>
  );
}
