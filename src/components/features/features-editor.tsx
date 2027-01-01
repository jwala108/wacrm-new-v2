'use client';

import { useTranslations } from 'next-intl';

import { Segments } from '@/components/ui/segments';
import { FEATURE_GROUPS, PARENT, type Feature, type FeatureGroup, type FeatureState } from '@/lib/features/registry';

export type FeatureStates = Partial<Record<Feature, FeatureState>>;

/** Every feature on, on but out of the client's sight, or off. */
export function FeaturesEditor({ features, limits, only, states = ['on', 'hidden', 'off'], note, disabled, onChange }: {
  features: FeatureStates;
  /** What the platform keeps from the agency: 'off' is shown shut, 'hidden' is not shown. */
  limits?: FeatureStates;
  /** Leaves out every other feature. */
  only?: readonly Feature[];
  states?: readonly FeatureState[];
  /** In place of the line under the list. */
  note?: string;
  disabled?: boolean;
  onChange: (features: FeatureStates) => void;
}) {
  const t = useTranslations('Features');
  const groups = (Object.keys(FEATURE_GROUPS) as FeatureGroup[])
    .map((group) => [group, (FEATURE_GROUPS[group] as readonly Feature[]).filter((f) => limits?.[f] !== 'hidden' && (!only || only.includes(f)))] as const)
    .filter(([, list]) => list.length > 0);
  return (
    <div className="space-y-6">
      {groups.map(([group, list]) => (
        <section key={group}>
          <h3 className="mb-1 text-sm font-semibold">{t(`groups.${group}`)}</h3>
          <ul className="divide-y divide-border">
            {list.map((feature) => {
              const parent = PARENT[feature];
              const shut = limits?.[feature] === 'off' || (parent && limits?.[parent] === 'off');
              const under = shut || (parent && features[parent] === 'off');
              return (
                <li key={feature} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-sm">
                    {t(`names.${feature}`)}
                    {shut && <span className="block text-xs text-muted-foreground">{t('notInPlan')}</span>}
                  </span>
                  <Segments
                    label={t(`names.${feature}`)}
                    value={under ? 'off' : (features[feature] ?? 'on')}
                    disabled={disabled || under}
                    options={states.map((value) => ({ value, label: t(`states.${value}`) }))}
                    onPick={(state) => onChange({ ...features, [feature]: state })}
                    className="shrink-0 sm:w-64"
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <p className="text-xs text-muted-foreground">{note ?? t('always')}</p>
    </div>
  );
}
