'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, Loader2, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { PlatformIcon } from '@/components/contacts/event-tick';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  choiceColumns,
  EVENT_KINDS,
  eventTitle,
  eventValue,
  kindsOf,
  stageChoice,
  type AdEvent,
} from '@/lib/capi/ad-events';
import type { ClickKind } from '@/lib/capi/events';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { LeadStage } from '@/types';
import { EventForm } from './event-form';
import { StageForm } from './stage-form';

type Choices = Partial<Record<ClickKind, string>>;

/** The event of each stage, for each way an ad lead can come in. */
export function StagesTab({ stages, events, canEdit, reload, onEditList }: {
  stages: LeadStage[];
  events: AdEvent[];
  canEdit: boolean;
  reload: () => Promise<void>;
  onEditList: () => void;
}) {
  const t = useTranslations('AdEvents');
  const [open, setOpen] = useState<string | null>(null);
  // What was chosen and not saved yet.
  const [changes, setChanges] = useState<Record<string, Choices>>({});
  const [busy, setBusy] = useState(false);

  const changed = stages.flatMap((stage) => {
    const columns = EVENT_KINDS.filter((k) => (changes[stage.id]?.[k] ?? stageChoice(stage, k)) !== stageChoice(stage, k));
    return columns.length ? [{ stage, values: Object.assign({}, ...columns.map((k) => choiceColumns(k, changes[stage.id][k]!))) }] : [];
  });
  const toggle = (key: string) => (next: boolean) => setOpen(next ? key : null);

  function choose(stageId: string, kind: ClickKind, value: string) {
    setChanges((now) => ({ ...now, [stageId]: { ...now[stageId], [kind]: value } }));
  }

  async function renamed(from: string | null, to: string | null) {
    if (from && to && from !== to) {
      setChanges((now) => Object.fromEntries(Object.entries(now).map(([id, choices]) => [
        id, Object.fromEntries(Object.entries(choices).map(([k, v]) => [k, v === from ? to : v])),
      ])));
    }
    await reload();
  }

  async function save() {
    setBusy(true);
    const db = createClient();
    const results = await Promise.all(changed.map(({ stage, values }) => db.from('lead_stages').update(values).eq('id', stage.id)));
    await reload();
    setBusy(false);
    if (results.some((r) => r.error)) toast.error(t('stages.failed'));
    else {
      setChanges({});
      toast.success(t('stages.saved'));
    }
  }

  const popover = 'w-72 border border-border p-3';
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-200 table-fixed text-sm">
            <thead className="bg-muted/40 text-left align-top">
              <tr>
                <th scope="col" className="w-[19%] p-3 pl-4 font-semibold">{t('stages.when')}</th>
                {EVENT_KINDS.map((kind) => (
                  <th key={kind} scope="col" className="p-3 font-semibold">
                    <span className="flex items-center gap-2">
                      <PlatformIcon platform={kind === 'google' ? 'google' : 'meta'} />
                      {t(`kinds.${kind}`)}
                    </span>
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                      {t('stages.goesTo', { to: kind === 'google' ? 'Google Ads' : 'Meta' })}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {stages.map((stage) => (
                <tr key={stage.id} className="border-t border-border">
                  <th scope="row" className="p-1.5 pl-2 text-left font-semibold">
                    <Popover open={open === stage.id} onOpenChange={toggle(stage.id)}>
                      <PopoverTrigger
                        disabled={!canEdit}
                        aria-label={t('stages.editStage', { name: stage.name })}
                        className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent"
                      >
                        <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} />
                        <span className="min-w-0 flex-1 wrap-break-word">
                          {stage.name}
                          {stage.is_default ? <span className="block text-xs font-normal text-muted-foreground">{t('stages.startsHere')}</span> : null}
                        </span>
                        {canEdit ? <Pencil className="size-3.5 shrink-0 text-muted-foreground" /> : null}
                      </PopoverTrigger>
                      <PopoverContent align="start" className={popover}>
                        <StageForm stage={stage} stages={stages} onChanged={reload} onClose={() => setOpen(null)} />
                      </PopoverContent>
                    </Popover>
                  </th>
                  {EVENT_KINDS.map((kind) => {
                    const key = `${stage.id}:${kind}`;
                    return (
                      <td key={kind} className="p-1.5">
                        <EventPicker
                          label={`${stage.name}, ${t(`kinds.${kind}`)}`}
                          kind={kind}
                          value={changes[stage.id]?.[kind] ?? stageChoice(stage, kind)}
                          events={events}
                          disabled={!canEdit}
                          open={open === key}
                          onOpenChange={toggle(key)}
                          onPick={(value) => choose(stage.id, kind, value)}
                          onEdited={renamed}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canEdit ? (
          <div className="border-t border-border p-2">
            <Popover open={open === 'new'} onOpenChange={toggle('new')}>
              <PopoverTrigger render={<Button variant="ghost" className="text-primary" />}>
                <Plus className="size-4" />
                {t('stages.add')}
              </PopoverTrigger>
              <PopoverContent align="start" className={popover}>
                <StageForm stage={null} stages={stages} onChanged={reload} onClose={() => setOpen(null)} />
              </PopoverContent>
            </Popover>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-[1_1_24rem] text-xs leading-relaxed text-muted-foreground">{t('stages.note')}</p>
        {canEdit ? (
          <>
            <Button variant="outline" onClick={onEditList}>{t('stages.editList')}</Button>
            <Button onClick={() => void save()} disabled={busy || changed.length === 0}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('stages.save')}
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

function EventPicker({ label, kind, value, events, disabled, open, onOpenChange, onPick, onEdited }: {
  label: string;
  kind: ClickKind;
  value: string;
  events: AdEvent[];
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (value: string) => void;
  onEdited: (from: string | null, to: string | null) => Promise<void>;
}) {
  const t = useTranslations('AdEvents.stages');
  // 'new', or the event that is being changed.
  const [editing, setEditing] = useState<AdEvent | 'new' | null>(null);
  const now = events.find((e) => eventValue(e) === value && kindsOf(e).includes(kind));
  const options = events.filter((e) => kindsOf(e).includes(kind) && (e.is_on || e === now));
  const row = 'min-h-9 flex-1 cursor-pointer rounded-md px-2.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setEditing(null);
        onOpenChange(next);
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        aria-label={label}
        className="flex h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-muted/50 px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
      >
        <span className={cn('min-w-0 flex-1 truncate', !value && 'text-muted-foreground')}>
          {value ? (now ? eventTitle(now) : value) : t('none')}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-96 w-68 gap-0 overflow-y-auto border border-border p-1.5">
        {editing ? (
          <div className="p-1.5">
            <EventForm
              event={editing === 'new' ? null : editing}
              events={events}
              platform={kind === 'google' ? 'google' : 'meta'}
              fixedOnly={kind === 'ctwa'}
              onCancel={() => setEditing(null)}
              onSaved={(saved) => {
                const from = editing === 'new' ? null : editing.name;
                if (editing === 'new') onPick(eventValue(saved));
                void onEdited(saved.platform === 'meta' ? from : null, saved.name);
                onOpenChange(false);
              }}
            />
          </div>
        ) : (
          <>
            <button type="button" aria-pressed={!value} className={cn(row, !value && 'bg-primary/10 font-semibold')} onClick={() => { onPick(''); onOpenChange(false); }}>
              {t('none')}
            </button>
            {options.map((e) => (
              <div key={e.id} className={cn('flex items-center rounded-md', e === now && 'bg-primary/10 font-semibold')}>
                <button type="button" aria-pressed={e === now} className={cn(row, 'min-w-0 wrap-break-word')} onClick={() => { onPick(eventValue(e)); onOpenChange(false); }}>
                  {eventTitle(e)}
                </button>
                {e.platform === 'google' || !e.is_default ? (
                  <button
                    type="button"
                    aria-label={t('editEvent', { name: eventTitle(e) })}
                    onClick={() => setEditing(e)}
                    className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                ) : null}
              </div>
            ))}
            <button type="button" className={cn(row, 'mt-1 flex items-center gap-1.5 rounded-t-none border-t border-border font-semibold text-primary')} onClick={() => setEditing('new')}>
              <Plus className="size-4" />
              {t('addEvent')}
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
