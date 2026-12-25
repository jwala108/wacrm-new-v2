'use client';

import { useEffect, useState } from 'react';
import { CircleAlert, Loader2, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import {
  currentPushSubscription,
  pushSupport,
  subscribeToPush,
  unsubscribeFromPush,
  type PushSupport,
} from '@/lib/push/client';
import { createClient } from '@/lib/supabase/client';

const KINDS = ['handover', 'assigned', 'task_due', 'every_message', 'whatsapp'] as const;
type Preferences = Record<(typeof KINDS)[number], boolean>;
const DEFAULTS: Preferences = {
  handover: true,
  assigned: true,
  task_due: true,
  every_message: false,
  whatsapp: true,
};

/** Alerts that arrive while the CRM is closed. The switch is for this device, the kinds for the person. */
export function PushNotificationsCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.pushNotifications');
  const { user, canEditSettings } = useAuth();
  const userId = user?.id;
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preferences, setPreferences] = useState<Preferences>(DEFAULTS);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      const [subscription, { data }] = await Promise.all([
        currentPushSubscription(),
        createClient()
          .from('push_preferences')
          .select('handover, assigned, task_due, every_message, whatsapp')
          .eq('user_id', userId)
          .maybeSingle(),
      ]);
      if (cancelled) return;
      setSupport(pushSupport());
      setOn(subscription !== null);
      if (data) setPreferences(data as Preferences);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  async function toggle(next: boolean) {
    setBusy(true);
    try {
      if (next) {
        const result = await subscribeToPush();
        if (result === 'denied') toast.error(t('denied'));
        setOn(result === 'on');
      } else {
        await unsubscribeFromPush();
        setOn(false);
      }
    } catch (err) {
      console.error('[push] switch failed:', err);
      toast.error(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const { sent } = (await res.json()) as { sent?: number };
      if (sent) toast.success(t('testSent'));
      else toast.error(t('testFailed'));
    } catch {
      toast.error(t('testFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function choose(kind: (typeof KINDS)[number], value: boolean) {
    if (!userId) return;
    const before = preferences;
    const next = { ...before, [kind]: value };
    setPreferences(next);
    const { error } = await createClient()
      .from('push_preferences')
      .upsert({ user_id: userId, ...next, updated_at: new Date().toISOString() });
    if (error) {
      setPreferences(before);
      toast.error(t('failed'));
    }
  }

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Smartphone className="size-4 text-muted-foreground" />
          {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {support === 'needs_home_screen' || support === 'unsupported' ? (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            {t(support === 'unsupported' ? 'unsupported' : 'iphoneHint')}
          </p>
        ) : (
          <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
            <div>
              <p className="text-sm font-medium text-foreground">{t('thisDevice')}</p>
              <p className="text-xs text-muted-foreground">{t('thisDeviceDesc')}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
              <Switch
                checked={on}
                disabled={busy || support === null}
                onCheckedChange={(next) => void toggle(next)}
                aria-label={t('thisDevice')}
              />
            </div>
          </div>
        )}
        {on && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void test()}>
            {t('test')}
          </Button>
        )}
        <p className="pt-1 text-xs font-medium text-muted-foreground">{t('tellMe')}</p>
        {/* Only the owner and admins are told that WhatsApp stopped. */}
        {KINDS.filter((kind) => kind !== 'whatsapp' || canEditSettings).map((kind) => (
          <label key={kind} className="flex items-center justify-between gap-4 text-sm text-foreground">
            {t(`kinds.${kind}`)}
            <Switch
              checked={preferences[kind]}
              onCheckedChange={(next) => void choose(kind, next)}
              aria-label={t(`kinds.${kind}`)}
            />
          </label>
        ))}
      </CardContent>
    </Card>
  );
}
