'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/hooks/use-auth';
import type { AdminClientRow } from '@/lib/admin/clients';
import { leaveClient, openClient, VISIT_KEY, visitTimeLeft } from '@/lib/admin/visit';
import { createClient } from '@/lib/supabase/client';

/** Another tab switched client, or the visit ran out: load again, so no screen shows one account under another's name. */
export function useFollowVisit() {
  const { accountId, profile } = useAuth();
  const visiting = profile?.visiting === true;
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === VISIT_KEY) window.location.assign('/dashboard');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!visiting) return;
    const check = async () => {
      const { data, error } = await createClient().rpc('visiting_account');
      if (!error && data !== accountId) window.location.assign(data ? '/dashboard' : '/admin');
    };
    window.addEventListener('focus', check);
    const timer = setInterval(check, 5 * 60_000);
    const end = setTimeout(() => void leaveClient(), Math.max(0, visitTimeLeft()));
    return () => {
      window.removeEventListener('focus', check);
      clearInterval(timer);
      clearTimeout(end);
    };
  }, [visiting, accountId]);
}

/** Above everything while an agency has a client's CRM open. */
export function VisitBar() {
  const t = useTranslations('Agency.visit');
  const { profile, account, accountId } = useAuth();
  const [clients, setClients] = useState<AdminClientRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  if (!profile?.visiting) return null;

  const load = () => {
    if (clients) return;
    fetch('/api/admin/clients')
      .then((res) => res.json())
      .then((data) => setClients(data.clients ?? []))
      .catch(() => setClients([]));
  };
  const run = async (go: () => Promise<boolean>) => {
    setBusy(true);
    if (!(await go())) {
      toast.error(t('failed'));
      setBusy(false);
    }
  };
  const others = clients?.filter((c) => c.accountId !== accountId && !c.isYou && c.status !== 'blocked');

  return (
    <div className="flex h-11 shrink-0 items-center gap-2 bg-primary px-3 text-sm text-primary-foreground sm:px-4">
      <button
        type="button"
        disabled={busy}
        onClick={() => run(leaveClient)}
        className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 font-medium hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowLeft className="size-4" />}
        <span className="hidden sm:inline">{t('back')}</span>
        <span className="sm:hidden">{t('backShort')}</span>
      </button>
      <DropdownMenu onOpenChange={(open) => open && load()}>
        <DropdownMenuTrigger
          disabled={busy}
          className="ml-auto flex min-h-9 min-w-0 items-center gap-1.5 rounded-lg px-2 hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none sm:mx-auto"
        >
          <span className="truncate">{t('inside', { name: account?.name ?? '' })}</span>
          <ChevronDown className="size-4 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="max-h-80 min-w-60 overflow-y-auto">
          {!others ? (
            <Loader2 className="m-3 size-4 animate-spin" />
          ) : others.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">{t('noOther')}</p>
          ) : (
            others.map((c) => (
              <DropdownMenuItem key={c.accountId} onClick={() => run(() => openClient(c.accountId))}>
                {c.name}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
