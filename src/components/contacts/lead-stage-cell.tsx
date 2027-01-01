'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

import { putLeadStage } from '@/lib/capi/client';
import { cn } from '@/lib/utils';
import type { LeadStage } from '@/types';

const PILL =
  'inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs font-medium whitespace-nowrap text-foreground';

/**
 * Inline lead stage picker for one row of the contacts table. Goes
 * through the same PUT route as the contact panel, so moving a row into
 * a mapped stage fires the Meta event too.
 */
export function LeadStageCell({
  contactId,
  stageId,
  stages,
  canEdit,
  onChanged,
  large,
}: {
  contactId: string;
  stageId: string | null;
  stages: LeadStage[];
  canEdit: boolean;
  onChanged: (contactId: string, stageId: string) => void;
  /** For a finger, in an open chat. */
  large?: boolean;
}) {
  const t = useTranslations('LeadStages');
  const [busy, setBusy] = useState(false);
  const stage = stages.find((s) => s.id === stageId) ?? null;

  if (!canEdit) {
    return stage ? <StageChip stage={stage} /> : null;
  }

  async function change(next: string) {
    if (!next || next === stageId) return;
    setBusy(true);
    try {
      const result = await putLeadStage(contactId, { stage_id: next }, {
        confirmText: (event) => t('confirmSend', { event }),
        failMessage: t('changeFailed'),
      });
      if (result === 'cancelled') return;
      onChanged(contactId, next);
      if (result === 'needs_value') toast.warning(t('amountMissing', { count: 1 }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('changeFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className={cn(PILL, large && 'h-9 px-3.5 text-sm')} onClick={(e) => e.stopPropagation()}>
      <span
        aria-hidden
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: stage?.color ?? '#9ca3af' }}
      />
      <select
        aria-label={t('label')}
        value={stageId ?? ''}
        disabled={busy}
        onChange={(e) => change(e.target.value)}
        // As wide as the chosen stage, not as the longest one.
        className={cn(
          "field-sizing-content h-6 max-w-36 cursor-pointer appearance-none truncate rounded bg-transparent pr-1 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
          large && "h-9",
        )}
      >
        {stageId ? null : <option value="">-</option>}
        {stages.some((s) => s.kind !== 'closed') ? (
          <optgroup label={t('openStages')}>
            {stages
              .filter((s) => s.kind !== 'closed')
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </optgroup>
        ) : null}
        {stages.some((s) => s.kind === 'closed') ? (
          <optgroup label={t('closedStages')}>
            {stages
              .filter((s) => s.kind === 'closed')
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </optgroup>
        ) : null}
      </select>
      {busy ? <Loader2 className="size-3 animate-spin text-muted-foreground" /> : null}
    </span>
  );
}

function StageChip({ stage }: { stage: LeadStage }) {
  return (
    <span className={`${PILL} py-0.5 pr-2.5`}>
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} />
      {stage.name}
    </span>
  );
}
