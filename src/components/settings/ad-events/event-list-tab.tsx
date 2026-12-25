'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { PlatformIcon } from '@/components/contacts/event-tick';
import { Button } from '@/components/ui/button';
import { EVENT_KINDS, eventTitle, eventValue, kindsOf, stageChoice, type AdEvent } from '@/lib/capi/ad-events';
import { createClient } from '@/lib/supabase/client';
import type { LeadStage } from '@/types';
import { EventForm } from './event-form';

/** The events that the dropdowns of the Stages table offer. */
export function EventListTab({ stages, events, canEdit, reload }: {
  stages: LeadStage[];
  events: AdEvent[];
  canEdit: boolean;
  reload: () => Promise<void>;
}) {
  const t = useTranslations('AdEvents');
  const [editing, setEditing] = useState<string | null>(null);
  // A row stays where it is while its box is ticked on and off.
  const [order] = useState(() => events.map((e) => e.id));
  const place = (e: AdEvent) => order.indexOf(e.id) + 1 || order.length + 1;
  const listed = [...events].sort((a, b) => place(a) - place(b));

  const usedBy = (event: AdEvent) =>
    stages.filter((s) => EVENT_KINDS.some((k) => kindsOf(event).includes(k) && stageChoice(s, k) === eventValue(event))).map((s) => s.name);

  async function change(event: AdEvent, action: 'on' | 'off' | 'delete') {
    const used = action === 'on' ? [] : usedBy(event);
    if (used.length) return void toast.error(t('list.used', { event: eventTitle(event), stages: used.join(', ') }));
    if (action === 'delete' && !window.confirm(t('list.deleteAsk', { event: eventTitle(event) }))) return;
    const table = createClient().from('ad_events');
    const { error } = await (action === 'delete' ? table.delete().eq('id', event.id) : table.update({ is_on: action === 'on' }).eq('id', event.id));
    if (error) toast.error(t('list.failed'));
    await reload();
  }

  const form = (event: AdEvent | null) => (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="max-w-md">
        <EventForm
          event={event}
          events={events}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('list.text')}</p>
        {canEdit ? <Button onClick={() => setEditing('new')}>{t('list.add')}</Button> : null}
      </div>
      {editing === 'new' ? form(null) : null}
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {listed.map((event) => editing === event.id ? <li key={event.id} className="p-2">{form(event)}</li> : (
          <li key={event.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
            <PlatformIcon platform={event.platform} />
            <div className="min-w-0 flex-[1_1_10rem]">
              <p className="font-semibold wrap-break-word">{eventTitle(event)}</p>
              <p className="text-xs text-muted-foreground">
                {event.platform === 'google'
                  ? event.name ? t('list.conversionId', { id: event.name }) : t('list.noId')
                  : t(event.is_default ? 'list.metas' : 'list.own')}
              </p>
            </div>
            <div className="flex flex-[2_1_14rem] flex-wrap gap-1.5">
              {kindsOf(event).map((k) => (
                <span key={k} className="rounded-full bg-muted px-2 py-0.5 text-xs whitespace-nowrap">{t(`kinds.${k}`)}</span>
              ))}
            </div>
            <label className="flex min-h-9 items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={event.is_on}
                disabled={!canEdit}
                aria-label={t('list.inUseOf', { event: eventTitle(event) })}
                onChange={() => void change(event, event.is_on ? 'off' : 'on')}
                className="size-4.5 accent-primary"
              />
              {t('list.inUse')}
            </label>
            {canEdit ? (
              <div className="flex w-32 justify-end gap-1.5">
                {event.platform === 'google' || !event.is_default ? (
                  <Button size="sm" variant="outline" aria-label={t('stages.editEvent', { name: eventTitle(event) })} onClick={() => setEditing(event.id)}>
                    {t('list.edit')}
                  </Button>
                ) : null}
                {event.is_default ? null : (
                  <Button size="sm" variant="ghost" className="text-red-700 dark:text-red-400" aria-label={t('list.deleteOf', { event: eventTitle(event) })} onClick={() => void change(event, 'delete')}>
                    {t('list.delete')}
                  </Button>
                )}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
