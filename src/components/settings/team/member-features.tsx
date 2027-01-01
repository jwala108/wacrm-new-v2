'use client';

import { useTranslations } from 'next-intl';

import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { MEMBER_FEATURES } from '@/lib/features/api';
import { PARENT, type Feature } from '@/lib/features/registry';
import { EMPTY_VIEW, featureState } from '@/lib/features/view';

/** What this one member may use, of what the company has. `blocked` holds the ones that are off. */
export function MemberFeatures({ blocked, disabled, onChange }: {
  blocked: string[];
  disabled?: boolean;
  onChange: (blocked: Feature[]) => void;
}) {
  const t = useTranslations('Features.names');
  const { view } = useAuth();
  const raw = view ?? EMPTY_VIEW;
  const off = MEMBER_FEATURES.filter((f) => blocked.includes(f));
  return (
    <ul className="divide-y divide-border border-y border-border">
      {MEMBER_FEATURES.filter((f) => featureState(raw, f) === 'on').map((feature) => {
        const parent = PARENT[feature];
        const under = !!parent && blocked.includes(parent);
        return (
          <li key={feature}>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm text-foreground">
              {t(feature)}
              <Switch
                aria-label={t(feature)}
                checked={!under && !blocked.includes(feature)}
                disabled={disabled || under}
                onCheckedChange={(on) => onChange(on ? off.filter((f) => f !== feature) : [...off, feature])}
              />
            </label>
          </li>
        );
      })}
    </ul>
  );
}
