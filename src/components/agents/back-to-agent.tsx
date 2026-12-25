import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';

/** Automations and Flows are parts of the AI Agent page. */
export function BackToAgent() {
  const t = useTranslations('Agents');
  return (
    <Link href="/agents" className="text-primary -ml-1 inline-flex items-center gap-0.5 rounded text-sm font-medium hover:underline">
      <ChevronLeft className="h-4 w-4" />
      {t('title')}
    </Link>
  );
}
