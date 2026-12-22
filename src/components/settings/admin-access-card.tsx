'use client';

import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Eye } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import { getDateLocale } from '@/i18n/date-locale';
import { createClient } from '@/lib/supabase/client';

/**
 * Tells the client each time the platform admin opened their CRM
 * ("Open CRM" on the Admin page). RLS shows the log to admin+ members
 * only; anyone else, or an empty log, renders nothing.
 */
export function AdminAccessCard() {
  const t = useTranslations('Settings.security');
  const dateLocale = getDateLocale(useLocale());
  const { accountId } = useAuth();
  const [entries, setEntries] = useState<{ id: string; created_at: string }[]>([]);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    createClient()
      .from('admin_access_log')
      .select('id, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data, error }) => {
        if (!cancelled && !error) setEntries(data ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (entries.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Eye className="size-4 text-primary" />
          {t('adminAccessTitle')}
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          {t('adminAccessDesc')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-1 text-sm text-foreground">
          {entries.map((e) => (
            <li key={e.id}>
              {t('adminAccessEntry', {
                date: format(new Date(e.created_at), 'PPp', { locale: dateLocale }),
              })}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
