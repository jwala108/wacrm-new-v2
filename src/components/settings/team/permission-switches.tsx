'use client';

import { useTranslations } from 'next-intl';

import { Switch } from '@/components/ui/switch';
import { memberAllows, ROLE_SWITCHES, type Permission, type Permissions } from '@/lib/auth/permissions';
import type { AccountRole } from '@/lib/auth/roles';

/** The switches a role has, on or off for this member. */
export function PermissionSwitches({
  role,
  permissions,
  onChange,
  disabled,
}: {
  role: AccountRole;
  permissions: Permissions;
  onChange: (key: Permission, on: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('Team.permissions');
  return (
    <ul className="divide-y divide-border border-y border-border">
      {ROLE_SWITCHES[role].map((key) => {
        const label = t(key === 'transfer' && role === 'admin' ? 'transferAny' : key);
        return (
          <li key={key}>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm text-foreground">
              {label}
              <Switch
                aria-label={label}
                checked={memberAllows(role, permissions, key)}
                disabled={disabled}
                onCheckedChange={(on) => onChange(key, on)}
              />
            </label>
          </li>
        );
      })}
    </ul>
  );
}
