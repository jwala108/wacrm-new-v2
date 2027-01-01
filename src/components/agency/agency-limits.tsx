'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Pick } from '@/components/drip/parts';
import { FeaturesEditor, type FeatureStates } from '@/components/features/features-editor';
import { Button } from '@/components/ui/button';
import { Segments } from '@/components/ui/segments';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { PANEL_PARTS, type Panel } from '@/lib/admin/panel';
import { FEATURES } from '@/lib/features/registry';

import { postJson } from './post-json';
import { StopDialog, type Use } from './stop-dialog';

interface Limits { features: FeatureStates; panel: Panel }

/** What one agency may have at all: for its own CRM, its clients and its own pages. */
export function AgencyLimits({ id, name, onClose, onSaved }: { id: string; name: string; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('Agency.limits');
  const tSetup = useTranslations('Agency.setup');
  const tStates = useTranslations('Features.states');
  const tTabs = useTranslations('Agency.tabs');
  const [saved, setSaved] = useState<(Limits & { use: Use }) | null>(null);
  const [draft, setDraft] = useState<Limits | null>(null);
  const [packages, setPackages] = useState<{ id: string; name: string; features: FeatureStates }[]>([]);
  const [tab, setTab] = useState<'features' | 'panel'>('features');
  const [warn, setWarn] = useState<Use | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/admin/agencies/${id}/limits`;

  useEffect(() => {
    let gone = false;
    Promise.all([
      fetch(url).then((res) => (res.ok ? res.json() : null)),
      fetch('/api/admin/packages').then((res) => (res.ok ? res.json() : null)),
    ]).catch(() => [null, null]).then(([data, list]) => {
      if (gone) return;
      if (!data) {
        toast.error(tSetup('loadFailed'));
        return onClose();
      }
      setSaved(data);
      setDraft({ features: data.features, panel: data.panel });
      setPackages(list?.packages ?? []);
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  const save = async () => {
    setWarn(null);
    setBusy(true);
    const { ok, data } = await postJson(url, draft, 'PUT').catch(() => ({ ok: false, data: {} as { error?: string } }));
    setBusy(false);
    if (!ok) return void toast.error(data.error ?? tSetup('saveFailed'));
    toast.success(tSetup('saved', { name }));
    onSaved();
    onClose();
  };
  const ask = () => {
    const stopping = FEATURES.filter((f) => draft?.features[f] === 'off' && saved?.features[f] !== 'off' && saved?.use[f]);
    if (stopping.length) setWarn(Object.fromEntries(stopping.map((f) => [f, saved!.use[f]])));
    else void save();
  };
  const changed = draft && saved && JSON.stringify(draft) !== JSON.stringify({ features: saved.features, panel: saved.panel });

  return (
    <Sheet open onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <div className="space-y-1 border-b border-border p-5 pr-14">
          <SheetTitle className="truncate text-lg font-semibold">{t('title', { name })}</SheetTitle>
          <SheetDescription>{t('text')}</SheetDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {!draft ? <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" /> : (
            <>
              <Segments label={tSetup('tabs.label')} value={tab} onPick={setTab} options={(['features', 'panel'] as const).map((value) => ({ value, label: t(`tabs.${value}`) }))} />
              {tab === 'features' ? (
                <>
                  {packages.length > 0 && (
                    <Pick
                      aria-label={t('fromPackage')} className="h-10 w-full" value="" disabled={busy}
                      onChange={(e) => setDraft({ ...draft, features: packages.find((p) => p.id === e.target.value)!.features })}
                    >
                      <option value="" disabled>{t('fromPackage')}</option>
                      {packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Pick>
                  )}
                  <FeaturesEditor features={draft.features} disabled={busy} note={t('note')} onChange={(features) => setDraft({ ...draft, features })} />
                </>
              ) : (
                <ul className="divide-y divide-border">
                  {PANEL_PARTS.map((part) => {
                    const label = part === 'domain' ? t('domain') : tTabs(part);
                    return (
                      <li key={part} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-sm">{label}</span>
                        <Segments
                          label={label}
                          value={draft.panel[part] ?? 'on'}
                          disabled={busy}
                          options={(['on', 'hidden', 'off'] as const).map((value) => ({ value, label: tStates(value) }))}
                          onPick={(state) => {
                            const { [part]: _gone, ...rest } = draft.panel;
                            setDraft({ ...draft, panel: state === 'on' ? rest : { ...rest, [part]: state } });
                          }}
                          className="shrink-0 sm:w-64"
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
        <div className="flex justify-end border-t border-border p-4">
          <Button className="min-h-10" disabled={busy || !changed} onClick={ask}>
            {busy && <Loader2 className="animate-spin" />}
            {tSetup('save')}
          </Button>
        </div>
        <StopDialog use={warn} onStop={() => void save()} onClose={() => setWarn(null)} />
      </SheetContent>
    </Sheet>
  );
}
