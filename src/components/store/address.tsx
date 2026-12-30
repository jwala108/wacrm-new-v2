'use client';

import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';
import type { Address } from '@/lib/store/types';

const FIELDS = [['name', 200], ['phone', 20], ['address_line1', 100], ['address_line2', 100], ['city', 100], ['state', 100], ['postal_code', 6]] as const;
export type TypedAddress = Partial<Record<(typeof FIELDS)[number][0], string>>;

export function AddressFields({ value, onChange }: { value: TypedAddress; onChange: (next: TypedAddress) => void }) {
  const t = useTranslations('Store.address');
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {FIELDS.map(([key, max]) => (
        <label key={key} className={`space-y-1.5 text-sm font-medium ${key.startsWith('address') ? 'sm:col-span-2' : ''}`}>
          {t(key)}
          <Input className="h-10 font-normal" maxLength={max} required={key !== 'phone' && key !== 'address_line2'} value={value[key] ?? ''}
            {...(key === 'postal_code' && { inputMode: 'numeric', pattern: '[0-9]{6}' })} onChange={(e) => onChange({ ...value, [key]: e.target.value })} />
        </label>
      ))}
    </div>
  );
}

export const addressText = (a: Address) => [a.name, a.phone, a.address_line1, a.address_line2, `${a.city}, ${a.state} ${a.postal_code}`].filter(Boolean).join('\n');
