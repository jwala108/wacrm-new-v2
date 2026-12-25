'use client';

import { AdminAccessCard } from './admin-access-card';
import { PasswordForm } from './password-form';
import { SessionsCard } from './sessions-card';
import { useTranslations } from 'next-intl';

/**
 * "Login & security" section — groups the former Profile-tab password
 * and active-sessions cards into their own dedicated home.
 */
export function SecurityPanel() {
  const t = useTranslations('Settings.security');
  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <div className="space-y-4">
        <PasswordForm />
        <SessionsCard />
        <AdminAccessCard />
      </div>
    </section>
  );
}
