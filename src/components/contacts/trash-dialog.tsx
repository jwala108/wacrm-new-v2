'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { createClient } from '@/lib/supabase/client';

const PAGE = 50;
/** The Trash is emptied after 30 days (migration 088). */
const daysLeft = (deletedAt: string) => Math.max(0, Math.ceil(30 - (Date.now() - Date.parse(deletedAt)) / 86_400_000));

interface TrashedContact {
  id: string;
  name: string | null;
  phone: string;
  deleted_at: string;
  deleted_by_name: string | null;
  total_count: number;
}

/** Deleted contacts, for 30 days. Mount it to open it. */
export function TrashDialog({
  onClose,
  onRestored,
}: {
  onClose: () => void;
  onRestored: () => void;
}) {
  const t = useTranslations('Contacts.trash');
  const locale = useLocale();
  const [shown, setShown] = useState(PAGE);
  const [rows, setRows] = useState<TrashedContact[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await createClient().rpc('list_trashed_contacts', {
      p_limit: shown,
      p_offset: 0,
    });
    if (error) toast.error(t('loadFailed'));
    setRows((data as TrashedContact[] | null) ?? []);
  }, [shown, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function run(action: 'restore_contacts' | 'purge_contacts', contact: TrashedContact) {
    const name = contact.name || contact.phone;
    if (action === 'purge_contacts' && !window.confirm(t('purgeConfirm', { name }))) return;
    setBusy(true);
    const { error } = await createClient().rpc(action, { p_contact_ids: [contact.id] });
    setBusy(false);
    if (error) {
      toast.error(t('failed'));
      return;
    }
    toast.success(t(action === 'restore_contacts' ? 'restored' : 'purged', { name }));
    if (action === 'restore_contacts') onRestored();
    void load();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-border bg-popover text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <div className="max-h-96 space-y-2 overflow-y-auto">
          {rows === null ? (
            <Loader2 className="mx-auto size-5 animate-spin text-primary" />
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            rows.map((c) => (
              <div key={c.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-foreground">{c.name || c.phone}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {t('deletedOn', {
                      date: new Date(c.deleted_at).toLocaleDateString(locale),
                      by: c.deleted_by_name || '-',
                    })}
                    {' · '}
                    {t('daysLeft', { days: daysLeft(c.deleted_at) })}
                  </p>
                </div>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('restore_contacts', c)}>
                  <RotateCcw className="size-3.5" />
                  {t('restore')}
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={t('purge', { name: c.name || c.phone })}
                  title={t('purge', { name: c.name || c.phone })}
                  onClick={() => void run('purge_contacts', c)}
                >
                  <Trash2 className="size-3.5 text-destructive" />
                </Button>
              </div>
            ))
          )}
          {rows && rows.length > 0 && rows.length < Math.min(Number(rows[0].total_count), 200) && (
            <Button variant="ghost" size="sm" onClick={() => setShown((n) => Math.min(n + PAGE, 200))}>
              {t('more')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
