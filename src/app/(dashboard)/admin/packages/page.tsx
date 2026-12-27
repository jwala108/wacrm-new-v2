'use client';

import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useApplyPackage } from '@/components/agency/apply-package';
import { SetupEditor, type ClientSetup } from '@/components/agency/client-features';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { postJson } from '@/components/agency/post-json';
import { useLoad } from '@/components/agency/use-load';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';

interface PackageRow extends ClientSetup { id: string; name: string; clients: string[] }

/** Ready sets of features, hidden pages and names. */
export default function PackagesPage() {
  const t = useTranslations('Agency.packages');
  const tAgency = useTranslations('Agency');
  const { data, failed, load } = useLoad<{ packages: PackageRow[] }>('/api/admin/packages');
  const [editing, setEditing] = useState<PackageRow | 'new' | null>(null);
  const give = useApplyPackage(load);
  if (!data) return <Waiting failed={failed} onRetry={load} />;

  return (
    <div className="space-y-5">
      <PageHead title={t('title')} text={t('text')}>
        <Button type="button" className="min-h-10" onClick={() => setEditing('new')}><Plus /> {t('new')}</Button>
      </PageHead>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {data.packages.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">{t('empty')}</li>}
        {data.packages.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
            <div className="min-w-0 flex-[1_1_12rem]">
              <p className="truncate font-medium text-foreground">{p.name}</p>
              <p className="text-xs text-muted-foreground">
                {t('off', { count: Object.values(p.features).filter((s) => s === 'off').length })} · {tAgency('clientCount', { count: p.clients.length })}
              </p>
            </div>
            {p.clients.length > 0 && (
              <Button type="button" variant="ghost" className="min-h-10 lg:min-h-8" disabled={give.busy} title={t('againHint')} onClick={() => void give.apply(p.id, p.clients)}>
                {t('again')}
              </Button>
            )}
            <Button type="button" variant="outline" className="min-h-10 lg:min-h-8" onClick={() => setEditing(p)}>{t('edit')}</Button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">{t('againHint')}</p>
      {give.dialog}
      {editing && <PackageSheet row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={load} />}
    </div>
  );
}

function PackageSheet({ row, onClose, onSaved }: { row: PackageRow | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Agency.packages');
  const tAgency = useTranslations('Agency');
  const [name, setName] = useState(row?.name ?? '');
  const [setup, setSetup] = useState<ClientSetup>({ features: row?.features ?? {}, hidden: row?.hidden ?? [], labels: row?.labels ?? {} });
  const [busy, setBusy] = useState(false);

  const send = async (work: ReturnType<typeof postJson>, done: string) => {
    setBusy(true);
    const { ok, data } = await work.catch(() => ({ ok: false, data: {} as { error?: string } }));
    setBusy(false);
    if (!ok) return void toast.error(data.error ?? tAgency('actionFailed'));
    toast.success(done);
    onClose();
    await onSaved();
  };

  return (
    <Sheet open onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <div className="border-b border-border p-5 pr-14">
          <SheetTitle className="truncate text-lg font-semibold">{row?.name ?? t('new')}</SheetTitle>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <div className="space-y-2">
            <Label htmlFor="package-name">{t('name')}</Label>
            <Input id="package-name" className="h-10" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </div>
          <SetupEditor setup={setup} disabled={busy} onChange={setSetup} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-4">
          {row ? (
            <Button
              variant="ghost" className="min-h-10 text-destructive" disabled={busy}
              onClick={() => {
                if (window.confirm(t('deleteConfirm', { name: row.name }))) void send(postJson(`/api/admin/packages?id=${row.id}`, undefined, 'DELETE'), t('deleted'));
              }}
            >
              {t('delete')}
            </Button>
          ) : <span />}
          <Button className="min-h-10" disabled={busy || !name.trim()} onClick={() => void send(postJson('/api/admin/packages', { ...(row && { id: row.id }), name, ...setup }, 'PUT'), t('saved'))}>
            {busy && <Loader2 className="animate-spin" />}
            {tAgency('setup.save')}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
