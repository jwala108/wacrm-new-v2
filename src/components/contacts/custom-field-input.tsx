'use client';

import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';
import type { CustomField } from '@/types';
import { cn } from '@/lib/utils';

const LOOK = 'h-8 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground';

/** The input that fits the kind of a custom field. A value of another shape stays as it is. */
export function CustomFieldInput({ field, value, onChange, className, placeholder }: {
  field: CustomField;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
}) {
  const t = useTranslations('Contacts.customFields');
  const kind = field.field_type;
  const choices = kind === 'yes_no' ? ['Yes', 'No'] : kind === 'choice' ? ((field.field_options?.choices as string[] | undefined) ?? []) : null;
  if (choices) {
    const known = choices.find((c) => c.toLowerCase() === value.toLowerCase());
    return (
      <select aria-label={field.field_name} value={known ?? value} onChange={(e) => onChange(e.target.value)} className={cn(LOOK, className)}>
        <option value="">{placeholder ?? '–'}</option>
        {[...choices, ...(value && !known ? [value] : [])].map((c) => (
          <option key={c} value={c}>{kind === 'yes_no' && choices.includes(c) ? t(c === 'Yes' ? 'yes' : 'no') : c}</option>
        ))}
      </select>
    );
  }
  const isDate = kind === 'date' && (!value || /^\d{4}-\d{2}-\d{2}$/.test(value));
  return (
    <Input
      aria-label={field.field_name}
      type={isDate ? 'date' : kind === 'phone' ? 'tel' : 'text'}
      inputMode={kind === 'number' ? 'decimal' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={cn('bg-muted border-border text-foreground h-8 text-sm placeholder:text-muted-foreground', className)}
    />
  );
}
