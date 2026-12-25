'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { LeadSourceIcon } from '@/components/contacts/lead-source-icon';
import { LeadScoreBadge } from '@/components/leads/lead-score';
import { BoardColumn, BoardFrame, DraggableCard } from '@/components/pipelines/board-frame';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { putLeadStage } from '@/lib/capi/client';
import type { ContactChat } from '@/lib/contacts/contact-list';
import type { filterRpcArgs, Sort } from '@/lib/contacts/lead-filters';
import { formatCurrency } from '@/lib/currency';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { contactHandle } from '@/lib/whatsapp/wa-identity';
import type { Contact, LeadStage } from '@/types';

const STEP = 25;
/** The most `list_contacts()` gives at once. */
const MOST = 200;

interface Lead {
  contact: Contact;
  chat: ContactChat;
}

interface Column {
  leads: Lead[];
  count: number;
  worth: number;
}

/**
 * The leads of the list as cards, one column per lead stage. It reads the
 * same rows with the same filters and saves the same field as the list, so
 * there is one stage per lead and nothing to keep in step.
 */
export function LeadBoard({
  stages,
  args,
  sort,
  version,
  canEdit,
  ownerNames,
  onOpen,
  onChanged,
}: {
  stages: LeadStage[];
  /** The list's filters. */
  args: ReturnType<typeof filterRpcArgs>;
  sort: Sort;
  /** Changes when the leads have to be read again. */
  version: number;
  canEdit: boolean;
  ownerNames: Map<string, string>;
  onOpen: (contactId: string) => void;
  onChanged: () => void;
}) {
  const t = useTranslations('Contacts.board');
  const tLead = useTranslations('LeadStages');
  const { defaultCurrency } = useAuth();
  const [columns, setColumns] = useState<Record<string, Column>>({});
  const [shown, setShown] = useState<Record<string, number>>({});
  const [paying, setPaying] = useState<{ lead: Lead; stage: LeadStage; from: string } | null>(null);
  const seq = useRef(0);
  /** No answer from before a move may put the card back. */
  const saving = useRef(0);

  const key = JSON.stringify([args, sort, stages.map((s) => s.id), shown]);
  useEffect(() => {
    const mine = ++seq.current;
    const db = createClient();
    const wanted = args.p_lead_stage_ids;
    // One question per stage: wait until the search is typed.
    const timer = setTimeout(() => void Promise.all(
      stages
        .filter((s) => !wanted || wanted.includes(s.id))
        .map(async (s) => {
          const { data, error } = await db.rpc('list_contacts', {
            ...args,
            p_lead_stage_ids: [s.id],
            p_sort: sort.by,
            p_desc: sort.desc,
            p_limit: shown[s.id] ?? STEP,
            p_offset: 0,
          });
          if (error) throw error;
          const leads = data as (Lead & { total_count: number })[];
          return [s.id, { leads, count: Number(leads[0]?.total_count ?? 0), worth: Number(leads[0]?.chat.total_value ?? 0) }] as const;
        }),
    ).then(
      (found) => {
        if (mine === seq.current && !saving.current) setColumns(Object.fromEntries(found));
      },
      () => {
        if (mine === seq.current) toast.error(t('loadFailed'));
      },
    ), 150);
    return () => clearTimeout(timer);
    // `key` stands for the filters, which are new objects on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);

  const all = Object.values(columns).flatMap((c) => c.leads);
  const find = (id: string) => all.find((l) => l.contact.id === id);

  function put(lead: Lead, to: string, value = lead.contact.lead_value ?? null) {
    setColumns((prev) => {
      const next = { ...prev };
      for (const [id, c] of Object.entries(prev)) {
        const old = c.leads.find((l) => l.contact.id === lead.contact.id);
        if (old) {
          next[id] = {
            leads: c.leads.filter((l) => l !== old),
            count: c.count - 1,
            worth: c.worth - Number(old.contact.lead_value ?? 0),
          };
        }
      }
      const c = next[to] ?? { leads: [], count: 0, worth: 0 };
      const moved = { ...lead, contact: { ...lead.contact, lead_stage_id: to, lead_value: value } };
      next[to] = { leads: [moved, ...c.leads], count: c.count + 1, worth: c.worth + Number(value ?? 0) };
      return next;
    });
  }

  async function move(lead: Lead, to: LeadStage, from: string, amount?: number | null, undo = false) {
    const before = lead.contact.lead_value ?? null;
    put(lead, to.id, amount === undefined ? before : amount);
    saving.current++;
    let saved = false;
    try {
      const result = await putLeadStage(
        lead.contact.id,
        { stage_id: to.id, ...(amount === undefined ? {} : { lead_value: amount }) },
        { confirmText: (event) => tLead('confirmSend', { event }), failMessage: tLead('changeFailed') },
      );
      saved = result !== 'cancelled';
      if (result === 'needs_value') toast.warning(tLead('amountMissing', { count: 1 }));
    } catch (error) {
      toast.error(t('wentBack', { name: nameOf(lead) }), {
        description: error instanceof Error ? error.message : tLead('changeFailed'),
      });
    }
    saving.current--;
    if (!saved) {
      put(lead, from, before);
      return;
    }
    const back = stages.find((s) => s.id === from);
    if (!undo && back) {
      toast.success(t('moved', { name: nameOf(lead), stage: to.name }), {
        action: {
          label: t('undo'),
          onClick: () => void move(lead, back, to.id, amount === undefined ? undefined : before, true),
        },
      });
    }
    onChanged();
  }

  function drop(id: string, stageId: string) {
    const lead = find(id);
    const stage = stages.find((s) => s.id === stageId);
    const from = lead?.contact.lead_stage_id;
    if (!lead || !stage || !from || from === stageId) return;
    // A sale without its amount would wait and never reach Meta.
    if (stage.meta_event === 'Purchase' && !Number(lead.contact.lead_value)) setPaying({ lead, stage, from });
    else void move(lead, stage, from);
  }

  const card = (lead: Lead, isOverlay = false) => (
    <LeadCard
      lead={lead}
      isCustomer={stages.find((s) => s.id === lead.contact.lead_stage_id)?.meta_event === 'Purchase'}
      owner={lead.contact.owner_id ? ownerNames.get(lead.contact.owner_id) : undefined}
      money={Number(lead.contact.lead_value) ? formatCurrency(Number(lead.contact.lead_value), defaultCurrency) : null}
      isOverlay={isOverlay}
      onOpen={() => onOpen(lead.contact.id)}
    />
  );

  return (
    <>
      <BoardFrame
        overlay={(id) => {
          const lead = find(id);
          return lead ? card(lead, true) : null;
        }}
        onDrop={drop}
      >
        {stages
          .filter((s) => columns[s.id])
          .map((stage) => {
            const { leads, count, worth } = columns[stage.id];
            return (
              <BoardColumn
                key={stage.id}
                stage={stage}
                count={count}
                note={worth ? formatCurrency(worth, defaultCurrency) : ''}
                hint={t(canEdit ? 'drop' : 'none')}
              >
                {leads.map((lead) => (
                  <DraggableCard key={lead.contact.id} id={lead.contact.id} disabled={!canEdit}>
                    {card(lead)}
                  </DraggableCard>
                ))}
                {count > leads.length ? (
                  leads.length < MOST ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShown({ ...shown, [stage.id]: Math.min(MOST, leads.length + STEP) })}
                    >
                      {t('more', { count: count - leads.length })}
                    </Button>
                  ) : (
                    <p className="px-1 py-2 text-xs text-muted-foreground">{t('rest', { count: count - leads.length })}</p>
                  )
                ) : null}
              </BoardColumn>
            );
          })}
      </BoardFrame>
      {paying ? (
        <AmountDialog
          name={nameOf(paying.lead)}
          stage={paying.stage.name}
          currency={defaultCurrency}
          onClose={() => setPaying(null)}
          onSave={(amount) => {
            setPaying(null);
            void move(paying.lead, paying.stage, paying.from, amount ?? undefined);
          }}
        />
      ) : null}
    </>
  );
}

const nameOf = ({ contact }: Lead) => contact.name || contactHandle(contact);

function LeadCard({
  lead,
  isCustomer,
  owner,
  money,
  isOverlay,
  onOpen,
}: {
  lead: Lead;
  isCustomer: boolean;
  owner: string | undefined;
  money: string | null;
  isOverlay: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations('Contacts.board');
  const { contact, chat } = lead;
  return (
    <div
      onClick={isOverlay ? undefined : onOpen}
      className={cn(
        'cursor-pointer rounded-xl border border-border bg-card px-3 py-2.5 text-sm',
        isOverlay ? 'shadow-xl' : 'hover:border-muted-foreground/40',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          // Enter and Space on the name open the lead instead of lifting the card.
          onKeyDown={(e) => e.stopPropagation()}
          className="min-w-0 truncate text-left font-semibold text-foreground outline-none hover:underline focus-visible:underline"
        >
          {nameOf(lead)}
        </button>
        <LeadScoreBadge
          contactId={contact.id}
          score={chat.score}
          isCustomer={isCustomer}
          canEdit={false}
          onChanged={() => {}}
          className={cn('shrink-0', !isCustomer && '-my-1 -mr-1')}
        />
      </div>
      <p className={cn('mt-0.5 min-h-5 truncate text-[13px]', chat.waiting ? 'text-orange-700 dark:text-orange-400' : 'text-muted-foreground')}>
        {chat.last_text || (chat.last_at ? '' : t('neverTalked'))}
      </p>
      <div className="mt-1.5 flex min-h-5 items-center gap-2">
        <LeadSourceIcon source={contact.lead_source ?? 'manual'} maybeAd={Boolean(contact.source_hint)} />
        {money ? <span className="text-[13px] font-semibold tabular-nums">{money}</span> : null}
        {owner ? (
          <span
            title={owner}
            className="ml-auto grid size-5 place-items-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary"
          >
            {owner.charAt(0).toUpperCase()}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function AmountDialog({
  name,
  stage,
  currency,
  onClose,
  onSave,
}: {
  name: string;
  stage: string;
  currency: string;
  onClose: () => void;
  /** Null: the amount comes later. */
  onSave: (amount: number | null) => void;
}) {
  const t = useTranslations('Contacts.board');
  const [amount, setAmount] = useState('');
  const value = Number(amount);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (value > 0) onSave(value);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('payTitle', { name })}</DialogTitle>
            <DialogDescription>{t('payNote', { stage })}</DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            aria-label={t('amount', { currency })}
            placeholder={t('amount', { currency })}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onSave(null)}>{t('payLater')}</Button>
            <Button type="submit" disabled={!(value > 0)}>{t('paySave')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
