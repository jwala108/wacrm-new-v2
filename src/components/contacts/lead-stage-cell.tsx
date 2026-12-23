'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Clock, Loader2 } from 'lucide-react';

import { putLeadStage } from '@/lib/capi/client';
import { formatEventValue } from '@/lib/capi/status-label';
import type { CapiEventLog, LeadStage } from '@/types';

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
}: {
  contactId: string;
  stageId: string | null;
  stages: LeadStage[];
  canEdit: boolean;
  onChanged: (contactId: string, stageId: string) => void;
}) {
  const t = useTranslations('LeadStages');
  const [busy, setBusy] = useState(false);
  const stage = stages.find((s) => s.id === stageId) ?? null;

  if (!canEdit) {
    return stage ? <StageChip stage={stage} /> : <span className="text-xs text-muted-foreground">-</span>;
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
    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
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
        className="h-7 max-w-36 rounded-md border border-transparent bg-transparent px-1 text-xs text-foreground outline-none hover:border-border focus:border-primary disabled:opacity-60"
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
    </div>
  );
}

function StageChip({ stage }: { stage: LeadStage }) {
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium"
      style={{ backgroundColor: stage.color + '20', color: stage.color }}
    >
      {stage.name}
    </span>
  );
}

/** Latest Meta Conversions API event for a contact, e.g. "Purchase · ₹5,000". */
export function MetaStatusBadge({
  event,
  fromAd,
}: {
  event: Pick<CapiEventLog, 'event_name' | 'status' | 'value' | 'currency' | 'error_message'> | null;
  fromAd: boolean;
}) {
  const t = useTranslations('LeadStages.column');
  const locale = useLocale();

  if (!event) {
    return (
      <span className="text-xs text-muted-foreground">{fromAd ? t('adLead') : '-'}</span>
    );
  }

  const amount = formatEventValue(event.value, event.currency, locale);
  const label = amount ? `${event.event_name} · ${amount}` : event.event_name;

  if (event.status === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-emerald-600" title={t('sent')}>
        <CheckCircle2 className="size-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  if (event.status === 'failed') {
    return (
      <span
        className="inline-flex items-center gap-1 text-xs text-destructive"
        title={event.error_message ?? t('failed')}
      >
        <AlertTriangle className="size-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  if (event.status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title={t('pending')}>
        <Clock className="size-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">{t('notFromAd')}</span>;
}
