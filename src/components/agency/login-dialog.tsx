'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { ShareOnce } from '@/components/settings/team/share-link';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { LoginChange } from '@/lib/admin/change-login';
import { buildLoginMessage } from '@/lib/admin/login-message';

import type { LoginDetails } from './login-message-card';
import { postJson } from './post-json';

interface Login { email: string; lastLoginAt: string | null; history: LoginChange[] }

/** The email and password of someone below: an agency's, a client's or a member's. `url` is their /login route. */
export function LoginDialog({ url, name, onClose, onChanged }: { url: string; name: string; onClose: () => void; onChanged: () => void }) {
  const t = useTranslations('Login');
  const format = useFormatter();
  const [login, setLogin] = useState<Login | null>(null);
  const [email, setEmail] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState<'email' | 'password' | null>(null);
  const [made, setMade] = useState<LoginDetails | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(url).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data) {
      toast.error(data?.error ?? t('failed'));
      return onClose();
    }
    setLogin(data);
    setEmail(data.email);
    // onClose is a new function on every render of the page behind.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, t]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const change = async (what: 'email' | 'password') => {
    setBusy(what);
    const { ok, data } = await postJson(url, what === 'email' ? { email } : {}).catch(() => ({ ok: false, data: {} as Record<string, string> }));
    setBusy(null);
    setSure(false);
    if (!ok) return void toast.error(data.error ?? t('failed'));
    if (what === 'email') {
      setMade(null);
      toast.success(t('emailDone'));
    } else setMade(data as LoginDetails);
    onChanged();
    await load();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title', { name })}</DialogTitle>
          <DialogDescription>{t('note')}</DialogDescription>
        </DialogHeader>
        {!login ? (
          <Loader2 className="mx-auto my-6 size-5 animate-spin text-muted-foreground" />
        ) : (
          <div className="space-y-6">
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void change('email'); }}>
              <Label htmlFor="login-email">{t('email')}</Label>
              <div className="flex gap-2">
                <Input id="login-email" type="email" required maxLength={254} className="h-10" value={email} disabled={!!busy} onChange={(e) => setEmail(e.target.value)} />
                <Button type="submit" variant="outline" className="h-10" disabled={!!busy || email.trim().toLowerCase() === login.email.toLowerCase()}>
                  {busy === 'email' && <Loader2 className="animate-spin" />}
                  {t('change')}
                </Button>
              </div>
            </form>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">{t('password')}</h3>
              {made ? (
                <div className="space-y-3 rounded-xl border border-primary/40 p-4">
                  <strong data-testid="new-password" className="block font-mono text-xl font-semibold tracking-wide break-all">{made.password}</strong>
                  <p className="text-sm text-amber-700 dark:text-amber-300">{t('once')}</p>
                  <ShareOnce copy={made.password} message={buildLoginMessage(made)} />
                </div>
              ) : sure ? (
                <div className="space-y-3 rounded-xl bg-muted p-4">
                  <p className="text-sm">{t('sure', { name })}</p>
                  <div className="flex gap-2">
                    <Button className="h-10" disabled={!!busy} onClick={() => void change('password')}>
                      {busy === 'password' && <Loader2 className="animate-spin" />}
                      {t('yes')}
                    </Button>
                    <Button variant="ghost" className="h-10" disabled={!!busy} onClick={() => setSure(false)}>{t('no')}</Button>
                  </div>
                </div>
              ) : (
                <Button variant="outline" className="h-10 w-full" disabled={!!busy} onClick={() => setSure(true)}>{t('make')}</Button>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">{t('history')}</h3>
              <p className="text-xs text-muted-foreground">
                {login.lastLoginAt ? t('lastLogin', { when: format.dateTime(new Date(login.lastLoginAt), { dateStyle: 'medium', timeStyle: 'short' }) }) : t('neverLogin')}
              </p>
              <ul className="space-y-2">
                {login.history.map((h) => (
                  <li key={h.at} className="text-sm break-words">
                    {h.action === 'password'
                      ? t('didPassword', { who: h.by ?? t('system') })
                      : t('didEmail', { who: h.by ?? t('system'), from: h.from ?? '', to: h.to ?? '' })}
                    <span className="block text-xs text-muted-foreground">
                      {format.dateTime(new Date(h.at), { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
