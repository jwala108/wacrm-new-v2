'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAgencyAccess } from '@/components/agency/agency-context';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { postJson } from '@/components/agency/post-json';
import { useLoad } from '@/components/agency/use-load';
import { Box, Hint, Pill } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import type { AgencyPlan } from '@/lib/admin/clients';

interface Answer {
  now: AgencyPlan & { running: boolean };
  plans: { id: string; name: string; price: number; client_limit: number | null }[];
  paymentsReady: boolean;
}

/** What the agency has, what it pays, and what else there is. */
export default function AgencyPlanPage() {
  const t = useTranslations('Agency.plan');
  const tAgency = useTranslations('Agency');
  const format = useFormatter();
  const { agency } = useAgencyAccess();
  const { data, failed, load } = useLoad<Answer>('/api/admin/plan');
  const [busy, setBusy] = useState<string | null>(null);
  if (!data) return <Waiting failed={failed} onRetry={load} />;
  const { now, plans, paymentsReady } = data;
  const owner = agency?.role === 'owner';

  const run = async (key: string, method: 'POST' | 'DELETE') => {
    setBusy(key);
    const { ok, data: answer } = await postJson('/api/admin/plan', method === 'POST' ? { planId: key } : undefined, method)
      .catch(() => ({ ok: false, data: {} as { error?: string; url?: string } }));
    if (ok && answer.url) return void window.location.assign(answer.url);
    if (ok) toast.success(t('stopped'));
    else toast.error(answer.error ?? tAgency('actionFailed'));
    await load();
    setBusy(null);
  };

  return (
    <div className="max-w-2xl space-y-5">
      <PageHead title={t('title')} />
      <Box title={now.plan ?? t('none')} aside={now.overdue ? <Pill tone="todo">{t('late')}</Pill> : undefined}>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">{t('clients')}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">{now.limit === null ? now.clients : t('of', { count: now.clients, limit: now.limit })}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('paidUntil')}</dt>
            <dd className="mt-0.5 text-lg font-semibold">{now.paidUntil ? format.dateTime(new Date(now.paidUntil), { dateStyle: 'medium' }) : t('nothingToPay')}</dd>
          </div>
        </dl>
        {!now.mayAdd && <Hint>{t(now.overdue ? 'lateText' : 'fullText')}</Hint>}
        {now.status === 'halted' && <Hint>{t('halted')}</Hint>}
        {now.running && owner && (
          <Button variant="outline" disabled={!!busy} onClick={() => window.confirm(t('stopConfirm')) && void run('stop', 'DELETE')}>
            {busy === 'stop' && <Loader2 className="animate-spin" />}
            {t('stop')}
          </Button>
        )}
      </Box>
      {plans.length > 0 && (
        <Box title={t('plans')} text={paymentsReady ? (now.running ? t('stopFirst') : undefined) : t('notReady')}>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {plans.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 p-3.5">
                <div className="min-w-0 flex-[1_1_10rem]">
                  <p className="font-medium">{p.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {p.client_limit === null ? t('anyClients') : tAgency('clientCount', { count: p.client_limit })}
                  </p>
                </div>
                <span className="text-sm tabular-nums">{t('month', { price: format.number(p.price, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }) })}</span>
                {owner && paymentsReady && !now.running && (
                  <Button className="min-h-10" disabled={!!busy} onClick={() => void run(p.id, 'POST')}>
                    {busy === p.id && <Loader2 className="animate-spin" />}
                    {t('pay')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Box>
      )}
    </div>
  );
}
