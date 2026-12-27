'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { closedParts, EMPTY_VIEW } from '@/lib/features/view';
import { ALL_PARTS, isPart, type Part } from '@/lib/features/registry';
import { createClient } from '@/lib/supabase/client';

import { PartsEditor } from './parts-editor';

/** The switches for one role, or for one member (`scope` is then the user id). */
export function HiddenFor({ scope, start, children }: {
  scope: string;
  /** What to show while the scope has no list of its own. */
  start?: string[];
  children?: React.ReactNode;
}) {
  const t = useTranslations('Parts');
  const { accountId, view, refreshProfile } = useAuth();
  const raw = view ?? EMPTY_VIEW;
  const saved = (raw.hidden[scope] ?? start ?? []).filter(isPart);
  const [draft, setDraft] = useState<Part[] | null>(null);
  const [busy, setBusy] = useState(false);
  // What the whole business does not have is not the owner's to give.
  const gone = closedParts(raw, { role: 'owner', userId: null, visiting: false });
  const parts = ALL_PARTS.filter((p) => !gone.has(p));
  const hidden = draft ?? saved;

  /** Null: back to how it was. */
  async function save(next: Part[] | null) {
    setBusy(true);
    const table = createClient().from('hidden_parts');
    const { data, error } = next
      ? await table.upsert({ account_id: accountId, scope, parts: next }).select('scope')
      : await table.delete().eq('account_id', accountId!).eq('scope', scope).select('scope');
    if (error || !data?.length) toast.error(t('saveFailed'));
    else {
      toast.success(t('saved'));
      await refreshProfile();
      setDraft(null);
    }
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <PartsEditor parts={parts} hidden={hidden} disabled={busy} onChange={setDraft} />
      <div className="flex flex-wrap items-center gap-2">
        <Button className="min-h-10" disabled={busy || !draft} onClick={() => void save(hidden)}>
          {busy && <Loader2 className="animate-spin" />}
          {t('save')}
        </Button>
        {children}
        {raw.hidden[scope] ? (
          <Button variant="ghost" className="min-h-10 text-muted-foreground" disabled={busy} onClick={() => void save(null)}>
            {t(start ? 'likeRole' : 'reset')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
