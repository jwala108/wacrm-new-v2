'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { deleteStage, makeFirstStage, swapStages } from '@/lib/capi/stage-edits';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { LeadStage, LeadStageKind } from '@/types';
import { FIELD } from './event-form';

const COLORS = ['#3b82f6', '#f59e0b', '#22c55e', '#a855f7', '#ef4444', '#14b8a6', '#ec4899', '#9ca3af'];

/** Name, colour, order, open or closed, and delete, for one stage. New leads start in the top one. */
export function StageForm({ stage, stages, onChanged, onClose }: {
  /** Null for a new one. */
  stage: LeadStage | null;
  stages: LeadStage[];
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations('AdEvents.stage');
  const { accountId } = useAuth();
  const [name, setName] = useState(stage?.name ?? '');
  const [color, setColor] = useState(stage?.color ?? COLORS[5]);
  const [kind, setKind] = useState<LeadStageKind>(stage?.kind ?? 'open');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const first = stage?.is_default ?? false;
  const at = stage ? stages.findIndex((s) => s.id === stage.id) : -1;
  // A colour picked on the other page stays on offer.
  const colors = COLORS.includes(color.toLowerCase()) ? COLORS : [color, ...COLORS];

  async function run(work: () => PromiseLike<{ error: { code?: string } | null }>, close: boolean) {
    setBusy(true);
    setError('');
    const { error: failed } = await work();
    await onChanged();
    setBusy(false);
    if (failed) setError(t(failed.code === '23505' ? 'nameTaken' : 'failed'));
    else if (close) onClose();
  }

  function save() {
    const values = { name: name.trim(), color, kind };
    if (!values.name) return setError(t('nameEmpty'));
    const db = createClient();
    void run(async () => {
      if (stage) return db.from('lead_stages').update(values).eq('id', stage.id);
      const position = Math.max(-1, ...stages.map((s) => s.position)) + 1;
      return db.from('lead_stages').insert({ account_id: accountId, position, ...values });
    }, true);
  }

  /** The stage that comes to the top takes the new leads, so a closed one cannot go there. */
  const canMove = (step: -1 | 1) => {
    const other = stages[at + step];
    return Boolean(other) && (Math.min(at, at + step) > 0 || (step < 0 ? stages[at] : other).kind !== 'closed');
  };
  const move = (step: -1 | 1) => run(async () => {
    const db = createClient();
    const other = stages[at + step];
    const moved = await swapStages(db, stages[at], other);
    const top = step < 0 ? stages[at] : other;
    return moved.error || Math.min(at, at + step) > 0 || top.is_default ? moved : makeFirstStage(db, top);
  }, false);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <p className="text-sm font-semibold text-foreground">{t(stage ? 'edit' : 'add')}</p>
      <label className="flex flex-col gap-1 text-xs font-semibold">
        {t('name')}
        <Input value={name} maxLength={60} placeholder={t('namePlaceholder')} onChange={(e) => setName(e.target.value)} className={FIELD} />
      </label>
      <div role="group" aria-label={t('color')} className="flex flex-wrap gap-2">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`${t('color')} ${c}`}
            aria-pressed={c === color}
            onClick={() => setColor(c)}
            className={cn('size-7 cursor-pointer rounded-full ring-offset-2 ring-offset-popover outline-none focus-visible:ring-2 focus-visible:ring-ring', c === color && 'ring-2 ring-foreground')}
            style={{ backgroundColor: c }}
          />
        ))}
      </div>
      <label className="flex flex-col gap-1 text-xs font-semibold">
        {t('kind')}
        <select value={kind} disabled={first} onChange={(e) => setKind(e.target.value as LeadStageKind)} className={FIELD}>
          <option value="open">{t('open')}</option>
          <option value="closed">{t('closed')}</option>
        </select>
      </label>
      {stage ? (
        <div className="flex gap-2">
          {([['up', -1, ArrowUp], ['down', 1, ArrowDown]] as const).map(([word, step, Icon]) => (
            <Button
              key={word}
              type="button"
              size="sm"
              variant="outline"
              className="flex-1"
              disabled={busy || !canMove(step)}
              onClick={() => void move(step)}
            >
              <Icon className="size-3.5" />
              {t(word)}
            </Button>
          ))}
        </div>
      ) : null}
      {asking || error ? (
        <p role="alert" className="text-xs leading-relaxed text-red-700 dark:text-red-400">
          {error || (first ? t('deleteFirst') : t('deleteAsk', { name: stages.find((s) => s.is_default)?.name ?? '-' }))}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('save')}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onClose}>{t('cancel')}</Button>
        {stage ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto text-red-700 hover:text-red-700 dark:text-red-400"
            disabled={busy || (asking && first)}
            onClick={() => (asking ? void run(() => deleteStage(createClient(), stage, stages), true) : setAsking(true))}
          >
            {t(asking && !first ? 'deleteSure' : 'delete')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
