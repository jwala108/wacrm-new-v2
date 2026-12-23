'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Eye } from 'lucide-react';
import { toast } from 'sonner';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';

/** Whether agents see every lead or only their own. */
export function LeadVisibilityCard() {
  const t = useTranslations('Settings.leadVisibility');
  const { accountId, canEditSettings } = useAuth();
  const [own, setOwn] = useState<boolean | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void createClient()
      .from('accounts')
      .select('agents_see_own_leads')
      .eq('id', accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setOwn(data.agents_see_own_leads as boolean);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  async function change(next: boolean) {
    if (!accountId) return;
    setOwn(next);
    const { data, error } = await createClient()
      .from('accounts')
      .update({ agents_see_own_leads: next })
      .eq('id', accountId)
      .select('agents_see_own_leads');
    if (error || !data?.length) {
      setOwn(!next);
      toast.error(t('failed'));
    } else {
      toast.success(t('saved'));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Eye className="size-4 text-primary" />
          {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex items-center justify-between gap-4 text-sm text-foreground">
          {t('switch')}
          <Switch
            checked={own ?? false}
            disabled={own === null || !canEditSettings}
            onCheckedChange={(next) => void change(next)}
            aria-label={t('switch')}
          />
        </label>
      </CardContent>
    </Card>
  );
}
