'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ClientsView } from '@/components/agency/clients-view';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import type { AdminClientRow } from '@/lib/admin/clients';

/** For the platform's owner: the clients of one agency. Their logins and features, not their CRM. */
export default function AgencyClientsPage() {
  const t = useTranslations('Agency.limits');
  const { agencyId } = useParams<{ agencyId: string }>();
  const { data, failed, load } = useLoad<{ clients: AdminClientRow[] }>(`/api/admin/clients?agency=${agencyId}`);
  if (!data) return <Waiting failed={failed} onRetry={load} />;
  return (
    <div className="space-y-5">
      <Link href="/admin/agencies" className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {t('back')}
      </Link>
      <PageHead title={t('clients')} text={t('clientsText')} />
      <ClientsView clients={data.clients} canManage canOpen={false} onChanged={load} />
    </div>
  );
}
