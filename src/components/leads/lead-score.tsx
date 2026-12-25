'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { Heat, LeadScore, ScoreReason, ScoreRule } from '@/lib/ai/lead-score';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const HEAT_COLOR: Record<Heat, string> = {
  hot: 'text-emerald-700 dark:text-emerald-400',
  warm: 'text-foreground',
  cold: 'text-muted-foreground',
};

/** What a rule is called on the screen. */
export function useRuleName() {
  const t = useTranslations('LeadScore.rules');
  return (rule: Pick<ScoreRule, 'id' | 'text'>) => rule.text ?? (t.has(rule.id) ? t(rule.id) : rule.id);
}

export const signed = (points: number) => (points > 0 ? `+${points}` : String(points).replace('-', '−'));

export function ReasonList({ reasons }: { reasons: ScoreReason[] }) {
  const nameOf = useRuleName();
  return (
    <ul className="space-y-1.5">
      {reasons.map((r) => (
        <li key={r.id} className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words">
            {nameOf(r)}
            {r.quote && <span className="block text-xs text-muted-foreground">“{r.quote}”</span>}
          </span>
          <span className="shrink-0 tabular-nums">{signed(r.points)}</span>
        </li>
      ))}
    </ul>
  );
}

/** The score with its reasons behind it. A person may put a number of their own. */
export function LeadScoreBadge({
  contactId,
  score,
  isCustomer,
  canEdit,
  onChanged,
  className,
  emptyClassName,
  full = false,
}: {
  contactId: string;
  score: LeadScore | null;
  isCustomer: boolean;
  canEdit: boolean;
  onChanged: () => void;
  className?: string;
  /** While there is no score. */
  emptyClassName?: string;
  /** "72 Hot" on a pill instead of the number alone. */
  full?: boolean;
}) {
  const t = useTranslations('LeadScore');
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState('');
  const [saving, setSaving] = useState(false);

  const pill = 'h-7 rounded-full bg-muted px-2.5 text-[13px] whitespace-nowrap';
  if (isCustomer) {
    return full ? (
      <span title={t('customer')} className={cn('inline-flex items-center font-semibold text-emerald-700 dark:text-emerald-400', pill, className)}>{t('customerShort')}</span>
    ) : (
      <span title={t('customer')} className={cn('inline-flex', className)}>
        <Check role="img" aria-label={t('customer')} className="size-4 text-emerald-600 dark:text-emerald-400" />
      </span>
    );
  }
  if (!score && !canEdit) return null;

  async function save(value: number | null) {
    setSaving(true);
    const { error } = await createClient().rpc('set_lead_score', { p_contact_id: contactId, p_value: value });
    setSaving(false);
    if (error) {
      toast.error(t('saveFailed'));
      return;
    }
    setOpen(false);
    onChanged();
  }

  const typed = Number(own);
  const good = own.trim() !== '' && Number.isInteger(typed) && typed >= 0 && typed <= 100;
  const label = score ? t('label', { value: score.value, heat: t(`heat.${score.heat}`) }) : t('none');

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setOwn('');
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={label}
            title={label}
            className={cn(
              'inline-flex h-7 min-w-8 items-center justify-center rounded-md px-1 text-sm font-semibold tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
              score
                ? HEAT_COLOR[score.heat]
                : cn('text-muted-foreground', emptyClassName),
              full && pill,
              className,
            )}
          />
        }
      >
        {full ? (score ? `${score.value} ${t(`heat.${score.heat}`)}` : t('noneShort')) : score ? score.value : '–'}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-3 p-3.5" onClick={(e) => e.stopPropagation()}>
        <p className="font-semibold">{score ? `${score.value}/100, ${t(`heat.${score.heat}`)}` : t('none')}</p>
        {score?.by_hand ? (
          <p className="text-muted-foreground">{t('byHand')}</p>
        ) : score ? (
          <>
            <ReasonList reasons={score.reasons} />
            {score.quiet_points ? (
              <p className="flex justify-between gap-3">
                {t('quiet', { days: score.quiet_days ?? 0 })}
                <span className="shrink-0 tabular-nums">{signed(-score.quiet_points)}</span>
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground">{t('noneHint')}</p>
        )}
        {canEdit && (
          <form
            className="flex items-center gap-2 border-t border-border pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (good) void save(typed);
            }}
          >
            <Input
              type="number"
              min={0}
              max={100}
              value={own}
              onChange={(e) => setOwn(e.target.value)}
              aria-label={t('own')}
              placeholder={t('own')}
            />
            <Button type="submit" variant="outline" disabled={!good || saving}>
              {t('set')}
            </Button>
            {score?.by_hand && (
              <Button type="button" variant="ghost" disabled={saving} onClick={() => void save(null)}>
                {t('backToAi')}
              </Button>
            )}
          </form>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The score of the lead whose chat is open. Read again when a message comes. */
export function ChatLeadScore({
  contactId,
  canEdit,
  changed,
  full,
}: {
  contactId: string;
  canEdit: boolean;
  full?: boolean;
  /** Anything that changes when the chat does. */
  changed: unknown;
}) {
  const [found, setFound] = useState<{ contactId: string; score: LeadScore | null; isCustomer: boolean } | null>(null);
  const load = useCallback(async () => {
    const db = createClient();
    const [score, contact] = await Promise.all([
      db.rpc('lead_score', { p_contact_id: contactId }),
      db.from('contacts').select('lead_stages(meta_event)').eq('id', contactId).maybeSingle(),
    ]);
    if (score.error || contact.error) return;
    const stage = contact.data?.lead_stages as { meta_event: string | null } | null | undefined;
    setFound({
      contactId,
      score: score.data as LeadScore | null,
      isCustomer: stage?.meta_event === 'Purchase',
    });
  }, [contactId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // The agent reads the chat a minute or two after the customer's message.
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load, changed]);
  if (found?.contactId !== contactId) return null;
  return (
    <LeadScoreBadge
      contactId={contactId}
      score={found.score}
      isCustomer={found.isCustomer}
      canEdit={canEdit}
      full={full}
      onChanged={() => void load()}
    />
  );
}
