'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { EyeOff, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { buttonVariants } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useView } from '@/hooks/use-view';
import { pageClosed, type Closed } from '@/lib/features/view';

/** In place of a page that this person does not have. */
export function ClosedNotice({ why }: { why: Closed }) {
  const t = useTranslations('Parts.closed');
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-20 text-center">
      <Lock className="size-6 text-muted-foreground" aria-hidden />
      <h1 className="text-lg font-semibold">{t(`${why}.title`)}</h1>
      <p className="text-sm text-muted-foreground">{t(`${why}.text`)}</p>
      <Link href="/dashboard" className={buttonVariants({ variant: 'outline' })}>{t('home')}</Link>
    </div>
  );
}

/** A page that is switched off or hidden is also shut by its address. */
export function PageGate({ children }: { children: ReactNode }) {
  const { closed } = useView();
  const { accountRole, profileLoading } = useAuth();
  const why = pageClosed(closed, usePathname());
  if (!why) return children;
  // Until the role is known the answer may be an old one.
  return accountRole && !profileLoading ? <ClosedNotice why={why} /> : null;
}

/** Above everything while the owner looks at the CRM as somebody else. */
export function PreviewBar() {
  const t = useTranslations('Parts.preview');
  const { preview, setPreview } = useView();
  if (!preview) return null;
  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-3 bg-foreground px-4 text-sm text-background">
      <span className="flex min-w-0 items-center gap-2">
        <EyeOff className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{t(preview)}</span>
      </span>
      <button
        type="button"
        onClick={() => setPreview(null)}
        className="min-h-9 shrink-0 rounded-lg px-2 font-medium hover:bg-background/15 focus-visible:ring-2 focus-visible:ring-background focus-visible:outline-none"
      >
        {t('stop')}
      </button>
    </div>
  );
}
