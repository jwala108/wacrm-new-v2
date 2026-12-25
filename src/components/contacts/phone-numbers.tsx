'use client';

import { useTranslations } from 'next-intl';
import { Plus, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MAX_PHONES, PHONE_LABELS, type PhoneNumber } from '@/lib/contacts/phones';

/** The numbers of a contact. The first one is where messages go. */
export function PhoneNumbers({ value, onChange }: { value: PhoneNumber[]; onChange: (next: PhoneNumber[]) => void }) {
  const t = useTranslations('Contacts.phones');
  const several = value.length > 1;
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t('title')}</legend>
      {value.map((number, i) => (
        <div key={i} className="space-y-1.5 rounded-lg border border-border p-2.5">
          <div className="flex items-center gap-1.5">
            <Input
              type="tel"
              value={number.phone}
              placeholder="+91 98765 43210"
              aria-label={t('number', { number: i + 1 })}
              onChange={(e) => onChange(value.map((n, at) => (at === i ? { ...n, phone: e.target.value } : n)))}
              className="h-8 min-w-0 flex-1 border-border bg-muted text-sm text-foreground"
            />
            {several && (
              <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={t('remove', { number: i + 1 })} onClick={() => onChange(value.filter((_, at) => at !== i))}>
                <X className="size-4" />
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <select
              value={number.label ?? ''}
              aria-label={t('kind', { number: i + 1 })}
              onChange={(e) =>
                onChange(value.map((n, at) => (at === i ? { ...n, label: (e.target.value || null) as PhoneNumber['label'] } : n)))
              }
              className="h-8 rounded-lg border border-border bg-muted px-1 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            >
              <option value="">{t('noLabel')}</option>
              {PHONE_LABELS.map((label) => (
                <option key={label} value={label}>{t(`labels.${label}`)}</option>
              ))}
            </select>
            {several && (
              <label className="flex w-fit items-center gap-2 text-xs text-muted-foreground">
                {/* Chosen moves to the top: the first number is the one in use. */}
                <input type="radio" name="main-phone" className="accent-primary" checked={i === 0} onChange={() => onChange([number, ...value.filter((_, at) => at !== i)])} />
                {t(i === 0 ? 'main' : 'makeMain')}
              </label>
            )}
          </div>
        </div>
      ))}
      {value.length < MAX_PHONES && (
        <Button type="button" variant="ghost" size="sm" className="px-1.5 text-primary" onClick={() => onChange([...value, { phone: '', label: 'alternate' }])}>
          <Plus className="size-3.5" />
          {t('add')}
        </Button>
      )}
    </fieldset>
  );
}
