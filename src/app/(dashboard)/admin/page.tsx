'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Shield } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ClientsTable } from '@/components/admin/clients-table';
import { LoginMessageCard, type LoginDetails } from '@/components/admin/login-message-card';
import { NewClientDialog } from '@/components/admin/new-client-dialog';
import { Button } from '@/components/ui/button';
import type { AdminClientRow } from '@/lib/admin/clients';

/**
 * Platform admin page: create client logins, see their health, reset,
 * block and open their CRM. Anyone else gets a "not found" page; the
 * API routes enforce the real check.
 */
export default function AdminPage() {
  const t = useTranslations('Admin');
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [clients, setClients] = useState<AdminClientRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  // The temporary password lives here only, and is dropped on close.
  const [login, setLogin] = useState<LoginDetails | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/me')
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setIsAdmin(data?.isPlatformAdmin === true);
      })
      .catch(() => {
        if (!cancelled) setIsAdmin(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/clients');
      if (res.status === 401 || res.status === 403) {
        setIsAdmin(false);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data?.clients)) {
        setLoadError(true);
        return;
      }
      setLoadError(false);
      setClients(data.clients as AdminClientRow[]);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isAdmin) load();
  }, [isAdmin, load]);

  if (isAdmin === null) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <p className="text-5xl font-bold text-muted-foreground">404</p>
        <h1 className="mt-4 text-lg font-semibold text-foreground">{t('notFoundTitle')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('notFoundBody')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="h-6 w-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('title')}</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <Button type="button" onClick={() => setNewOpen(true)}>
          <Plus className="size-4" />
          {t('newClient')}
        </Button>
      </div>

      {login && <LoginMessageCard details={login} onClose={() => setLogin(null)} />}

      {loadError ? (
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <p className="text-sm text-red-400">{t('loadFailed')}</p>
          <Button type="button" variant="outline" onClick={load}>
            {t('retry')}
          </Button>
        </div>
      ) : clients === null ? (
        <div className="flex justify-center py-8">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <ClientsTable clients={clients} onChanged={load} onLoginDetails={setLogin} />
      )}

      <NewClientDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={(details) => {
          setLogin(details);
          load();
        }}
      />
    </div>
  );
}
