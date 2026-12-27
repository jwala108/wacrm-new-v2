'use client';

import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';
import { COUNTED, MAX_NAME, NAMES, type Labels, type Name } from '@/lib/features/names';

/** The business's own names; an empty box keeps the usual one. */
export function NamesEditor({ labels, disabled, onChange }: { labels: Labels; disabled?: boolean; onChange: (labels: Labels) => void }) {
  const t = useTranslations('Parts.own');
  const put = (name: Name, key: 'one' | 'many', value: string) =>
    onChange({ ...labels, [name]: { ...(labels[name] ?? { one: '' }), [key]: value } });
  const box = (name: Name, key: 'one' | 'many') => (
    <Input
      value={labels[name]?.[key] ?? ''}
      maxLength={MAX_NAME}
      disabled={disabled}
      placeholder={t(`${name}.${key}` as 'lead.one')}
      aria-label={t(key === 'one' ? 'oneFor' : 'manyFor', { name: t(`${name}.one`) })}
      onChange={(e) => put(name, key, e.target.value)}
      className="h-10"
    />
  );
  return (
    <div className="space-y-3">
      <div aria-hidden className="hidden grid-cols-[8rem_1fr_1fr] gap-3 text-xs text-muted-foreground sm:grid">
        <span />
        <span>{t('one')}</span>
        <span>{t('many')}</span>
      </div>
      {NAMES.map((name) => (
        <div key={name} className="grid grid-cols-2 items-center gap-x-3 gap-y-1.5 sm:grid-cols-[8rem_1fr_1fr]">
          <span className="col-span-2 text-sm font-medium sm:col-span-1">{t(`${name}.one`)}</span>
          {box(name, 'one')}
          {COUNTED.includes(name) ? box(name, 'many') : null}
        </div>
      ))}
    </div>
  );
}
