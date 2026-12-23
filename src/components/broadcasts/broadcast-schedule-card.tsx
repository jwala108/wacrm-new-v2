'use client';

import { useState } from 'react';
import { CalendarClock, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan } from '@/hooks/use-can';
import { nextFullHour, toLocalInput } from '@/lib/local-datetime';
import type { Broadcast } from '@/types';

/** Change the time of a scheduled broadcast, send it now, or stop it. */
export function BroadcastScheduleCard({
  broadcast,
  onChanged,
}: {
  broadcast: Broadcast;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Broadcasts.schedule');
  const locale = useLocale();
  const canSend = useCan('send-messages');
  const [editing, setEditing] = useState(false);
  const [at, setAt] = useState('');
  const [busy, setBusy] = useState(false);

  const scheduled = broadcast.status === 'scheduled';
  const sending = broadcast.status === 'sending';
  if (!broadcast.server_delivery || (!scheduled && !sending)) return null;

  async function call(path: 'schedule' | 'cancel', body: object, done: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/whatsapp/broadcast/${broadcast.id}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(data.error || t('failed'));
      } else {
        toast.success(done);
        setEditing(false);
      }
      await onChanged();
    } catch {
      toast.error(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-3 text-sm">
        {sending ? (
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
        ) : (
          <CalendarClock className="h-5 w-5 text-primary" />
        )}
        <div>
          <p className="font-medium text-foreground">
            {sending
              ? t('sendingTitle')
              : t('scheduledTitle', {
                  when: new Date(broadcast.scheduled_at ?? '').toLocaleString(locale, {
                    dateStyle: 'full',
                    timeStyle: 'short',
                  }),
                })}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {sending ? t('sendingHint') : t('scheduledHint')}
          </p>
        </div>
      </div>

      {canSend &&
        (editing ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="datetime-local"
              aria-label={t('newTime')}
              value={at}
              onChange={(e) => setAt(e.target.value)}
              className="w-56"
            />
            <Button
              size="sm"
              disabled={busy || !at}
              onClick={() =>
                call('schedule', { scheduled_at: new Date(at).toISOString() }, t('moved'))
              }
            >
              {t('save')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
              {t('back')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {scheduled && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setAt(
                      toLocalInput(
                        broadcast.scheduled_at ? new Date(broadcast.scheduled_at) : nextFullHour(),
                      ),
                    );
                    setEditing(true);
                  }}
                >
                  {t('changeTime')}
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => call('schedule', { scheduled_at: null }, t('started'))}
                >
                  {t('sendNow')}
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => call('cancel', {}, t('cancelled'))}
              className="border-red-500/30 text-red-400 hover:bg-red-500/10"
            >
              {sending ? t('stop') : t('cancel')}
            </Button>
          </div>
        ))}
    </div>
  );
}
