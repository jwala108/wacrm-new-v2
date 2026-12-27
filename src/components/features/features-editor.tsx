'use client';

import { useTranslations } from 'next-intl';

import { Segments } from '@/components/ui/segments';
import { FEATURE_GROUPS, PARENT, type Feature, type FeatureGroup, type FeatureState } from '@/lib/features/registry';

export type FeatureStates = Partial<Record<Feature, FeatureState>>;

/** Every feature on, on but out of the client's sight, or off. */
export function FeaturesEditor({ features, disabled, onChange }: {
  features: FeatureStates;
  disabled?: boolean;
  onChange: (features: FeatureStates) => void;
}) {
  const t = useTranslations('Features');
  return (
    <div className="space-y-6">
      {(Object.keys(FEATURE_GROUPS) as FeatureGroup[]).map((group) => (
        <section key={group}>
          <h3 className="mb-1 text-sm font-semibold">{t(`groups.${group}`)}</h3>
          <ul className="divide-y divide-border">
            {FEATURE_GROUPS[group].map((feature) => {
              const parent = PARENT[feature];
              const under = parent && features[parent] === 'off';
              return (
                <li key={feature} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-sm">{t(`names.${feature}`)}</span>
                  <Segments
                    label={t(`names.${feature}`)}
                    value={under ? 'off' : (features[feature] ?? 'on')}
                    disabled={disabled || under}
                    options={(['on', 'hidden', 'off'] as const).map((value) => ({ value, label: t(`states.${value}`) }))}
                    onPick={(state) => onChange({ ...features, [feature]: state })}
                    className="shrink-0 sm:w-64"
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <p className="text-xs text-muted-foreground">{t('always')}</p>
    </div>
  );
}
