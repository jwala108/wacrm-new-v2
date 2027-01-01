'use client';

import { useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAgency } from '@/components/agency/use-agency';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segments } from '@/components/ui/segments';
import { useAuth } from '@/hooks/use-auth';

import { send } from './team/types';

/** Same floor as in /api/account/password. */
const MIN_PASSWORD = 8;

/**
 * Nobody changes their own login: the level above does. Only the platform's
 * owner, who has nobody above them, gets the form.
 */
export function LoginCard() {
  const t = useTranslations('Settings.security');
  const { user } = useAuth();
  const own = useAgency(user?.id)?.isPlatformAdmin;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <KeyRound className="size-4 text-primary" />
          {t('loginTitle')}
        </CardTitle>
        <CardDescription className="break-words">{t(own ? 'loginOwner' : 'loginAsk')}</CardDescription>
      </CardHeader>
      <CardContent>
        {own ? <OwnLoginForm /> : <p className="text-sm break-all">{user?.email}</p>}
      </CardContent>
    </Card>
  );
}

function OwnLoginForm() {
  const t = useTranslations('Settings.security');
  const tProfile = useTranslations('Settings.profile');
  const [what, setWhat] = useState<'password' | 'email'>('password');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (what === 'password' && next !== again) return void toast.error(tProfile('passwordMismatch'));
    setBusy(true);
    try {
      await send('POST', '/api/account/password', { current, [what]: next });
      // The change ended this session too.
      window.location.href = '/login';
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tProfile('unknownError'));
      setBusy(false);
    }
  };
  const field = (id: string, label: string, value: string, set: (v: string) => void, props: React.ComponentProps<typeof Input>) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} required className="h-10" value={value} disabled={busy} onChange={(e) => set(e.target.value)} {...props} />
    </div>
  );

  return (
    <form onSubmit={save} className="space-y-4">
      <Segments
        label={t('loginTitle')}
        value={what}
        disabled={busy}
        options={[{ value: 'password', label: tProfile('passwordTitle') }, { value: 'email', label: tProfile('email') }]}
        onPick={(value) => {
          setWhat(value);
          setNext('');
          setAgain('');
        }}
      />
      {field('current-password', tProfile('currentPassword'), current, setCurrent, { type: 'password', autoComplete: 'current-password' })}
      {what === 'email' ? field('new-email', t('newEmail'), next, setNext, { type: 'email', maxLength: 254 }) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {field('new-password', tProfile('newPassword'), next, setNext, { type: 'password', autoComplete: 'new-password', minLength: MIN_PASSWORD })}
          {field('confirm-password', tProfile('confirmPassword'), again, setAgain, { type: 'password', autoComplete: 'new-password' })}
        </div>
      )}
      <Button type="submit" className="h-10" disabled={busy || !current || !next}>
        {busy && <Loader2 className="animate-spin" />}
        {tProfile('saveChanges')}
      </Button>
    </form>
  );
}
