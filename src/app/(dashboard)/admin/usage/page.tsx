'use client';

import { Download } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import type { ClientSpend } from '@/app/api/admin/usage/route';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Pill } from '@/components/drip/parts';
import { downloadCsv, Figures, SpendTable } from '@/components/settings/billing/parts';
import { Button } from '@/components/ui/button';
import { openClient } from '@/lib/admin/visit';
import { rupees } from '@/lib/billing/spend';

/** What each client spent this month, and how near its limit it is. */
export default function AgencyUsagePage() {
  const t = useTranslations('Agency.usage');
  const tAgency = useTranslations('Agency');
  const format = useFormatter();
  const { data, failed, load } = useLoad<{ from: string; clients: ClientSpend[] }>('/api/admin/usage');
  if (!data) return <Waiting failed={failed} onRetry={load} />;

  const rows = data.clients.map((c) => ({ ...c, total: c.whatsapp + c.ai + c.calling })).sort((a, b) => b.total - a.total);
  const sum = (key: 'whatsapp' | 'ai' | 'calling' | 'total') => rows.reduce((n, c) => n + c[key], 0);
  const used = (c: (typeof rows)[number]) => (c.limit ? Math.floor((c.total / c.limit) * 100) : null);
  const open = async (id: string) => {
    if (!(await openClient(id))) toast.error(tAgency('actionFailed'));
  };
  const status = (c: (typeof rows)[number]) => {
    const percent = used(c);
    if (c.stopped) return <Pill tone="todo">{t('stopped')}</Pill>;
    if (percent === null) return <span className="text-muted-foreground">{t('noLimit')}</span>;
    return <Pill tone={percent >= 75 ? 'todo' : 'good'}>{t(percent >= 100 ? 'over' : 'used', { percent })}</Pill>;
  };

  return (
    <div className="space-y-5">
      <PageHead title={t('title', { month: format.dateTime(new Date(data.from), { month: 'long', timeZone: 'UTC' }) })} text={t('text')}>
        <Button
          variant="outline"
          onClick={() => downloadCsv(`client-usage-${data.from.slice(0, 7)}.csv`, [
            [t('client'), `${t('whatsapp')} (INR)`, `${t('ai')} (INR)`, `${t('calling')} (INR)`, `${t('total')} (INR)`, `${t('limit')} (INR)`],
            ...rows.map((c) => [c.name, c.whatsapp.toFixed(2), c.ai.toFixed(2), c.calling.toFixed(2), c.total.toFixed(2), c.limit === null ? '' : String(c.limit)]),
          ])}
        >
          <Download className="size-4" />
          {t('download')}
        </Button>
      </PageHead>
      <Figures
        items={[
          { label: t('all'), value: rupees(sum('total')) },
          { label: t('whatsapp'), value: rupees(sum('whatsapp')) },
          { label: t('ai'), value: rupees(sum('ai')) },
          { label: t('calling'), value: rupees(sum('calling')) },
        ]}
      />
      <SpendTable
        head={[t('client'), t('whatsapp'), t('ai'), t('calling'), t('total'), t('limit')]}
        empty={t('empty')}
        lines={rows.map((c) => ({
          key: c.accountId,
          name: c.isYou ? c.name : <button type="button" onClick={() => void open(c.accountId)} className="text-left font-medium text-primary hover:underline">{c.name}</button>,
          note: c.isYou ? tAgency('you') : undefined,
          cells: [rupees(c.whatsapp), rupees(c.ai), rupees(c.calling), <b key="total" className="font-semibold">{rupees(c.total)}</b>, <span key="limit">{status(c)}</span>],
        }))}
      />
    </div>
  );
}
