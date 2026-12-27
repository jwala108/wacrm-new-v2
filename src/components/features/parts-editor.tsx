'use client';

import { useTranslations } from 'next-intl';

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Switch } from '@/components/ui/switch';
import { PART_AREAS, partsOf, type Part, type PartArea } from '@/lib/features/registry';

/** One switch for every part of the screen: on means it is seen. */
export function PartsEditor({
  parts,
  hidden,
  disabled,
  onChange,
}: {
  /** What may be hidden here. */
  parts: readonly Part[];
  hidden: readonly Part[];
  disabled?: boolean;
  onChange: (hidden: Part[]) => void;
}) {
  const t = useTranslations('Parts');
  const areas = PART_AREAS.map((area) => ({ area, parts: partsOf(area).filter((p) => parts.includes(p)) })).filter((a) => a.parts.length);

  const list = (rows: Part[]) => (
    <ul className="divide-y divide-border">
      {rows.map((part) => (
        <li key={part}>
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-1.5 text-sm">
            <span>{t(`names.${part}` as 'names.menu.inbox')}</span>
            <Switch
              checked={!hidden.includes(part)}
              disabled={disabled}
              onCheckedChange={(on) => onChange(on ? hidden.filter((h) => h !== part) : [...hidden, part])}
            />
          </label>
        </li>
      ))}
    </ul>
  );
  if (areas.length === 1) return list(areas[0].parts);
  return (
    <Accordion className="rounded-xl border border-border bg-card px-4">
      {areas.map(({ area, parts: rows }) => {
        const off = rows.filter((p) => hidden.includes(p)).length;
        return (
          <AccordionItem key={area} value={area}>
            <AccordionTrigger className="min-h-12 items-center gap-3 hover:no-underline">
              <span className="flex-1">{t(`areas.${area satisfies PartArea}`)}</span>
              <span className="text-xs font-normal text-muted-foreground">{t('hiddenCount', { count: off })}</span>
            </AccordionTrigger>
            <AccordionContent>{list(rows)}</AccordionContent>
          </AccordionItem>
        );
      })}
    </Accordion>
  );
}
