'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';

/** The More tab: moves the lead to the Trash, after asking. Owner and admins only. */
export function DeleteLead({ contactId, name, onDeleted, onRestored }: {
  contactId: string;
  name: string;
  onDeleted: () => void;
  onRestored: () => void;
}) {
  const t = useTranslations('AdEvents.delete');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function undo() {
    const { error } = await createClient().rpc('restore_contacts', { p_contact_ids: [contactId] });
    if (error) return void toast.error(t('undoFailed'));
    toast.success(t('restored', { name }));
    onRestored();
  }

  async function remove() {
    setBusy(true);
    const { data, error } = await createClient().rpc('trash_contacts', { p_contact_ids: [contactId] });
    setBusy(false);
    if (error || !data) return void toast.error(t('failed'));
    setAsking(false);
    toast.success(t('done'), { duration: 10_000, action: { label: t('undo'), onClick: () => void undo() } });
    onDeleted();
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-[1_1_12rem]">
        <p className="text-sm font-semibold text-foreground">{t('title')}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t('text')}</p>
      </div>
      <Button
        variant="outline"
        onClick={() => setAsking(true)}
        className="border-red-300 text-red-700 hover:bg-red-50 hover:text-red-700 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
      >
        <Trash2 className="size-4" />
        {t('title')}
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ask', { name })}</AlertDialogTitle>
            <AlertDialogDescription>{t('askText')}</AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>{t('stops')}</li>
            <li>{t('eventsStay')}</li>
            <li>{t('comesBack')}</li>
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('keep')}</AlertDialogCancel>
            <Button disabled={busy} onClick={() => void remove()} className="bg-red-700 text-white hover:bg-red-800">
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('title')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
