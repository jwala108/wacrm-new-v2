'use client'

import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import { betterVersion } from '@/lib/landing/lead'
import type { LandingPage } from '@/lib/landing/page'
import { percent, sum, type Result } from '@/lib/landing/results'

/** The two versions side by side, and the choice that ends the test. */
export function TestResults({ page, results, busy, onChange }: {
  page: LandingPage
  results: Result[]
  busy: boolean
  onChange: (values: Partial<LandingPage>) => Promise<void>
}) {
  const t = useTranslations('Ads.landing')
  const { b, ...a } = page.content
  const [ofA, ofB] = ['a', 'b'].map((v) => sum(results.filter((r) => r.variant === `${page.test_id}:${v}`)))
  const better = betterVersion(ofA, ofB)
  return (
    <section aria-label={t('test')} className="rounded-xl bg-muted/60 p-4">
      <p className="text-sm">
        <span className="font-medium">{t('test')}</span>{' '}
        <span className="text-muted-foreground">{better ? t('testBetter', { version: better.toUpperCase() }) : t('testEarly')}</span>
      </p>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {([['a', a, ofA], ['b', { ...a, ...b }, ofB]] as const).map(([key, content, numbers]) => (
          <li key={key} className="flex items-center gap-4 rounded-lg bg-card p-3">
            <span className="text-2xl font-semibold tabular-nums">{percent(numbers) ?? t('none')}</span>
            <div className="min-w-0 flex-1 text-sm">
              <p className="truncate font-medium">{key.toUpperCase()}: {content.headline}</p>
              <p className="text-muted-foreground">{t('leadsOf', { leads: numbers.leads, visitors: numbers.visitors })}</p>
            </div>
            <Button variant={better === key ? 'default' : 'outline'} disabled={busy} onClick={() => void onChange({ content, test_id: null })}>
              {t('keep', { version: key.toUpperCase() })}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
