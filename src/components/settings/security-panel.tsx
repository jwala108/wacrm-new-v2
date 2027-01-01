'use client';

import { AdminAccessCard } from './admin-access-card';
import { LoginCard } from './login-card';
import { SessionsCard } from './sessions-card';

/**
 * "Login & security" section — who changes this login, and the active sessions.
 */
export function SecurityPanel() {
  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <div className="space-y-4">
        <LoginCard />
        <SessionsCard />
        <AdminAccessCard />
      </div>
    </section>
  );
}
