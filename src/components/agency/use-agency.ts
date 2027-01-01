'use client';

import { useEffect, useState } from 'react';

import type { OwnLogin } from '@/lib/admin/change-login';
import type { Agency } from '@/lib/admin/platform-admin';

export interface AgencyAccess {
  agency: Agency | null;
  isPlatformAdmin: boolean;
  ownLogin: OwnLogin;
  /** The password came from the level above. */
  tempPassword: boolean;
}

export const NOTHING: AgencyAccess = { agency: null, isPlatformAdmin: false, ownLogin: null, tempPassword: false };

/** What this person may do on the agency pages and with their own login. Null while loading. */
export function useAgency(userId: string | undefined): AgencyAccess | null {
  const [access, setAccess] = useState<AgencyAccess | null>(null);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    fetch('/api/admin/me')
      .then((res) => res.json())
      .catch(() => NOTHING)
      .then((data) => {
        if (!cancelled) setAccess({ ...NOTHING, ...data });
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  return access;
}
