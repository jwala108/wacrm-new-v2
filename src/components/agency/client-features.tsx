'use client';

import { useEffect, useState } from 'react';
import { Eye, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { FeaturesEditor, type FeatureStates } from '@/components/features/features-editor';
import { NamesEditor } from '@/components/features/names-editor';
import { PartsEditor } from '@/components/features/parts-editor';
import { Button } from '@/components/ui/button';
import { Segments } from '@/components/ui/segments';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import type { AdminClientRow } from '@/lib/admin/clients';
import { openClient } from '@/lib/admin/visit';
import type { Labels } from '@/lib/features/names';
import { AGENCY_PARTS, FEATURES, type Part } from '@/lib/features/registry';

import { postJson } from './post-json';
import { StopDialog, type Use } from './stop-dialog';

export interface ClientSetup {
  features: FeatureStates;
  hidden: Part[];
  labels: Labels;
}
const TABS = ['features', 'menu', 'settings', 'dash', 'names'] as const;
type Tab = (typeof TABS)[number];

/** The five tabs, for one client or for a package. */
export function SetupEditor({ setup, limits, disabled, onChange }: { setup: ClientSetup; limits?: FeatureStates; disabled?: boolean; onChange: (setup: ClientSetup) => void }) {
  const t = useTranslations('Agency.setup');
  const [tab, setTab] = useState<Tab>('features');
  return (
    <div className="space-y-4">
      <Segments label={t('tabs.label')} value={tab} onPick={setTab} className="max-sm:[&>button]:text-xs" options={TABS.map((value) => ({ value, label: t(`tabs.${value}`) }))} />
      {tab === 'features' ? (
        <FeaturesEditor features={setup.features} limits={limits} disabled={disabled} onChange={(features) => onChange({ ...setup, features })} />
      ) : tab === 'names' ? (
        <>
          <p className="text-sm text-muted-foreground">{t('namesNote')}</p>
          <NamesEditor labels={setup.labels} disabled={disabled} onChange={(labels) => onChange({ ...setup, labels })} />
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t('partsNote')}</p>
          <PartsEditor
            parts={AGENCY_PARTS.filter((p) => p.startsWith(`${tab}.`))}
            hidden={setup.hidden}
            disabled={disabled}
            onChange={(hidden) => onChange({ ...setup, hidden })}
          />
        </>
      )}
    </div>
  );
}

/** What one client has, sees, and calls things. */
export function ClientFeatures({ row, canOpen = true, onClose }: { row: AdminClientRow; canOpen?: boolean; onClose: () => void }) {
  const t = useTranslations('Agency.setup');
  const [saved, setSaved] = useState<(ClientSetup & { use: Use; limits: FeatureStates }) | null>(null);
  const [setup, setSetup] = useState<ClientSetup | null>(null);
  const [warn, setWarn] = useState<Use | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/admin/clients/${encodeURIComponent(row.accountId)}/features`;

  useEffect(() => {
    let gone = false;
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = (await res.json()) as ClientSetup & { use: Use; limits: FeatureStates };
        if (gone) return;
        setSaved(data);
        setSetup({ features: data.features, hidden: data.hidden, labels: data.labels });
      })
      .catch(() => {
        if (gone) return;
        toast.error(t('loadFailed'));
        onClose();
      });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  const save = async () => {
    setWarn(null);
    setBusy(true);
    const { ok, data } = await postJson(url, setup, 'PUT').catch(() => ({ ok: false, data: {} as { error?: string } }));
    setBusy(false);
    if (!ok) return void toast.error(data.error ?? t('saveFailed'));
    toast.success(t('saved', { name: row.name }));
    onClose();
  };
  const ask = () => {
    const stopping = FEATURES.filter((f) => setup?.features[f] === 'off' && saved?.features[f] !== 'off' && saved?.use[f]);
    if (stopping.length) setWarn(Object.fromEntries(stopping.map((f) => [f, saved!.use[f]])));
    else void save();
  };
  const changed = setup && saved && JSON.stringify(setup) !== JSON.stringify({ features: saved.features, hidden: saved.hidden, labels: saved.labels });

  return (
    <Sheet open onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <div className="border-b border-border p-5 pr-14">
          <SheetTitle className="truncate text-lg font-semibold">{t('title', { name: row.name })}</SheetTitle>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {setup ? <SetupEditor setup={setup} limits={saved?.limits} disabled={busy} onChange={setSetup} /> : <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" />}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-4">
          {canOpen && <Button
            variant="ghost"
            className="min-h-10"
            disabled={busy || !setup || !!changed || row.blocked}
            title={changed ? t('saveFirst') : undefined}
            onClick={async () => {
              if (!(await openClient(row.accountId, { preview: 'owner' }))) toast.error(t('loadFailed'));
            }}
          >
            <Eye /> {t('seeAs')}
          </Button>}
          <Button className="ml-auto min-h-10" disabled={busy || !changed} onClick={ask}>
            {busy && <Loader2 className="animate-spin" />}
            {t('save')}
          </Button>
        </div>
        <StopDialog use={warn} onStop={() => void save()} onClose={() => setWarn(null)} />
      </SheetContent>
    </Sheet>
  );
}
