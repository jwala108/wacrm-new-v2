'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import { LoginMessageCard, type LoginDetails } from './login-message-card';

/** The login to send someone. Its temporary password lives here only, and is dropped on close. */
export function useLoginCard() {
  const t = useTranslations('Agency');
  const [login, setLogin] = useState<LoginDetails | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Bring it into view: it may open far above the row whose button made it.
  useEffect(() => {
    if (!login) return;
    const frame = requestAnimationFrame(() => {
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      ref.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [login]);

  // A new login would replace the one on screen, and its password is shown
  // only once: ask first.
  const mayReplace = useCallback(
    () => !login || window.confirm(t('replaceLoginConfirm', { email: login.email })),
    [login, t],
  );

  const card = login && (
    <div ref={ref} tabIndex={-1} className="scroll-mt-4 outline-none">
      <LoginMessageCard details={login} onClose={() => setLogin(null)} />
    </div>
  );
  return { card, show: setLogin, mayReplace };
}
