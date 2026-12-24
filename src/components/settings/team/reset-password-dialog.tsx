'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Choice } from '@/components/leads/choice';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

import { ShareOnce } from './share-link';
import { firstName, nameOf, send, type TeamMember } from './types';

export function ResetPasswordDialog({ member, onClose }: { member: TeamMember; onClose: () => void }) {
  const t = useTranslations('Team.password');
  const first = firstName(nameOf(member));
  const [way, setWay] = useState<'temp' | 'email'>('temp');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ password: string; loginUrl: string } | null>(null);

  async function reset() {
    setBusy(true);
    try {
      const data = await send<{ password: string; loginUrl: string }>(
        'POST',
        `/api/account/members/${member.user_id}/password`,
        { way },
      );
      if (way === 'temp') {
        setMade(data);
      } else {
        toast.success(t('sent', { name: first }));
        onClose();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title', { name: first })}</DialogTitle>
        </DialogHeader>
        {made ? (
          <>
            <div className="rounded-xl bg-primary/10 p-4">
              <span className="block text-xs text-muted-foreground">{t('temp')}</span>
              <strong
                data-testid="temp-password"
                className="mt-1 block font-mono text-xl font-semibold tracking-wide break-all text-foreground"
              >
                {made.password}
              </strong>
            </div>
            <p className="text-sm text-muted-foreground">{t('once', { name: first })}</p>
            <ShareOnce
              copy={made.password}
              message={t('message', { email: member.email ?? '', password: made.password, url: made.loginUrl })}
            />
          </>
        ) : (
          <>
            <div role="radiogroup" aria-label={t('title', { name: first })} className="space-y-2">
              <Choice
                on={way === 'temp'}
                onPick={() => setWay('temp')}
                title={t('wayTemp')}
                text={t('wayTempText', { name: first })}
              />
              <Choice
                on={way === 'email'}
                onPick={() => setWay('email')}
                title={t('wayEmail')}
                text={t('wayEmailText', { email: member.email ?? '' })}
              />
            </div>
            <p className="text-sm text-muted-foreground">{t('note', { name: first })}</p>
            <Button className="h-11 w-full" disabled={busy} onClick={() => void reset()}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t('go')}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
