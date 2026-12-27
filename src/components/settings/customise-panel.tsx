'use client';

import { useState } from 'react';
import { Eye, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { HiddenFor } from '@/components/features/hidden-for';
import { NamesEditor } from '@/components/features/names-editor';
import { Button } from '@/components/ui/button';
import { Segments } from '@/components/ui/segments';
import { useAuth } from '@/hooks/use-auth';
import { useView } from '@/hooks/use-view';
import { readLabels, type Labels } from '@/lib/features/names';
import { createClient } from '@/lib/supabase/client';

/** Settings > My account > Customise: own names, and what each role sees. */
export function CustomisePanel() {
  const t = useTranslations('Settings.customise');
  const tRoles = useTranslations('Settings.roles');
  const { accountId, isOwner, profile, view, refreshProfile } = useAuth();
  const { setPreview } = useView();
  const forAdmins = isOwner || profile?.visiting === true;
  const [role, setRole] = useState<'admin' | 'agent' | 'viewer'>('agent');
  const [draft, setDraft] = useState<Labels | null>(null);
  const [busy, setBusy] = useState(false);
  const labels = draft ?? view?.labels ?? {};

  async function saveNames(next: Labels) {
    setBusy(true);
    const { data, error } = await createClient().from('accounts').update({ labels: readLabels(next) }).eq('id', accountId!).select('id');
    if (error || !data?.length) toast.error(t('saveFailed'));
    else {
      toast.success(t('saved'));
      await refreshProfile();
      setDraft(null);
    }
    setBusy(false);
  }

  return (
    <div className="max-w-2xl space-y-10">
      <section className="space-y-4">
        <div>
          <h3 className="font-semibold">{t('names')}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('namesText')}</p>
        </div>
        <NamesEditor labels={labels} disabled={busy} onChange={setDraft} />
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-10" disabled={busy || !draft} onClick={() => void saveNames(labels)}>
            {busy && <Loader2 className="animate-spin" />}
            {t('save')}
          </Button>
          {view && Object.keys(view.labels).length > 0 ? (
            <Button variant="ghost" className="min-h-10 text-muted-foreground" disabled={busy} onClick={() => void saveNames({})}>
              {t('usualNames')}
            </Button>
          ) : null}
        </div>
      </section>
      <section className="space-y-4">
        <div>
          <h3 className="font-semibold">{t('see')}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('seeText')}</p>
        </div>
        <Segments
          label={t('see')}
          value={role}
          onPick={setRole}
          options={(forAdmins ? (['admin', 'agent', 'viewer'] as const) : (['agent', 'viewer'] as const)).map((value) => ({ value, label: tRoles(value) }))}
        />
        <HiddenFor key={role} scope={role}>
          <Button variant="outline" className="min-h-10" onClick={() => setPreview(role)}>
            <Eye /> {t('seeAs', { role: tRoles(role) })}
          </Button>
        </HiddenFor>
      </section>
    </div>
  );
}
