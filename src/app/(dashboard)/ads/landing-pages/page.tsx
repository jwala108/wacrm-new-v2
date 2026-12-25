'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronDown, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'

import { AdTabs } from '@/components/ads/ad-tabs'
import { LeadSourceIcon } from '@/components/contacts/lead-source-icon'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Pick, Pill } from '@/components/drip/parts'
import { DomainBox } from '@/components/landing/domain-box'
import { Editor, type Draft } from '@/components/landing/editor'
import { TestResults } from '@/components/landing/test-results'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/hooks/use-auth'
import { isInTime, type LandingPage } from '@/lib/landing/page'
import { percent, sum, type Result } from '@/lib/landing/results'
import { createClient } from '@/lib/supabase/client'

/** Meta and Google fill in the words between { } for each ad. */
const LINKS = {
  copyMeta: '?utm_source=facebook&utm_campaign={{campaign.name}}&ad_id={{ad.id}}',
  copyGoogle: '?utm_source=google&utm_medium=cpc&utm_campaign={campaignid}',
  copy: '',
}
const PERIODS = ['7', '30', 'all'] as const
const SOURCES = ['meta', 'google', 'website'] as const

export default function LandingPagesPage() {
  const t = useTranslations('Ads.landing')
  const { accountId, account, accountRole, canEditSettings } = useAuth()
  const [pages, setPages] = useState<LandingPage[] | 'failed' | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [domain, setDomain] = useState<{ domain: string; is_ok: boolean } | null>(null)
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('30')
  const [editing, setEditing] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!accountId) return
    const db = createClient()
    const since = period === 'all' ? {} : { p_since: new Date(Date.now() - Number(period) * 86_400_000).toISOString() }
    const [list, numbers, own] = await Promise.all([
      db.from('landing_pages').select('*').eq('account_id', accountId).order('created_at', { ascending: false }),
      db.rpc('landing_results', since),
      db.from('landing_domains').select('domain, is_ok').eq('account_id', accountId).maybeSingle(),
    ])
    setPages(list.error || numbers.error ? 'failed' : (list.data as LandingPage[]))
    setResults((numbers.data ?? []) as Result[])
    setDomain(own.data)
  }, [accountId, period])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (canEditSettings) void load()
  }, [canEditSettings, load])

  async function change(page: LandingPage, values: Partial<LandingPage>) {
    setBusy(page.id)
    const { error } = await createClient().from('landing_pages').update(values).eq('id', page.id)
    if (error) toast.error(t('saveFailed'))
    await load()
    setBusy(null)
  }

  const address = (slug: string) => `${domain?.is_ok ? `https://${domain.domain}` : window.location.origin}/p/${slug}`
  async function copy(link: string) {
    await navigator.clipboard.writeText(link).then(() => toast.success(t('copied')), () => toast.error(link))
  }

  const blank = (): Draft => ({
    slug: '', name: t('defaults.name'), is_on: false, calling_code: '91', first_message: null,
    lead_stage_id: null, tag_ids: [], owner_id: null, starts_at: null, ends_at: null, test_id: null,
    content: {
      headline: t('defaults.headline'), text: t('defaults.text'), points: t('defaults.points').split('\n'),
      nameLabel: t('defaults.nameLabel'), phoneLabel: t('defaults.phoneLabel'), button: t('defaults.button'),
      consent: t('defaults.consent', { business: account?.name || t('defaults.business') }), thanks: t('defaults.thanks'),
    },
  })
  /** The same page once more, off, under a free link. Its numbers and its test start anew. */
  function copyOf(page: LandingPage): Draft {
    const taken = new Set((pages as LandingPage[]).map((p) => p.slug))
    const base = page.slug.slice(0, 55).replace(/-+$/, '')
    let n = 2
    while (taken.has(`${base}-${n}`)) n++
    return { ...page, id: undefined, slug: `${base}-${n}`, name: t('copyName', { name: page.name }).slice(0, 80), is_on: false, test_id: null }
  }

  if (accountRole && !canEditSettings) {
    return <div><AdTabs /><p className="py-16 text-center text-sm text-muted-foreground">{t('adminsOnly')}</p></div>
  }
  if (editing) {
    return <div><AdTabs /><Editor page={editing} onClose={() => { setEditing(null); void load() }} /></div>
  }
  return (
    <div>
      <AdTabs />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[70ch] flex-1 basis-72 text-sm text-muted-foreground">{t('intro')}</p>
        <div className="flex gap-3">
          <Pick aria-label={t('period')} value={period} onChange={(e) => setPeriod(e.target.value as typeof period)}>
            {PERIODS.map((p) => <option key={p} value={p}>{t(`periods.${p}`)}</option>)}
          </Pick>
          <Button size="lg" onClick={() => setEditing(blank())}>{t('new')}</Button>
        </div>
      </div>
      {pages === null ? (
        <Skeleton className="h-56" />
      ) : pages === 'failed' ? (
        <p role="alert" className="py-16 text-center text-sm text-muted-foreground">{t('loadFailed')}</p>
      ) : pages.length === 0 ? (
        <p className="border-t border-border py-16 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {pages.map((page) => {
            const own = results.filter((r) => r.landing_page_id === page.id)
            const all = sum(own)
            const live = page.is_on && isInTime(page)
            return (
              <li key={page.id} className="space-y-4 py-5">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-center gap-2 font-medium break-words">
                      {page.name}
                      {page.is_on && !live && <Pill tone="todo">{t(isInTime({ ...page, starts_at: null }) ? 'waiting' : 'ended')}</Pill>}
                    </p>
                    <p className="text-sm break-all text-muted-foreground">/p/{page.slug}</p>
                  </div>
                  <dl className="flex gap-6 text-sm">
                    {([['visitors', all.visitors], ['leadsTitle', all.leads], ['rate', percent(all)]] as const).map(([key, value]) => (
                      <div key={key} className="min-w-16">
                        <dt className="text-muted-foreground">{t(key)}</dt>
                        <dd className="text-xl font-semibold tabular-nums">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <label className="flex w-24 items-center gap-2 text-sm">
                    <Switch checked={page.is_on} disabled={busy === page.id} onCheckedChange={(is_on) => void change(page, { is_on })} aria-label={t('on', { name: page.name })} />
                    {page.is_on ? t('live') : t('off')}
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {page.is_on && (
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="outline" />}>{t('copy')}<ChevronDown /></DropdownMenuTrigger>
                        <DropdownMenuContent className="w-auto">
                          {(['copyMeta', 'copyGoogle', 'copy'] as const).map((key) => (
                            <DropdownMenuItem key={key} onClick={() => void copy(address(page.slug) + LINKS[key])}>{t(key === 'copy' ? 'copyPlain' : key)}</DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    {live && (
                      <Button variant="ghost" size="icon" aria-label={t('open')} title={t('open')} nativeButton={false} render={<a href={`/p/${page.slug}`} target="_blank" rel="noopener" />}>
                        <ExternalLink />
                      </Button>
                    )}
                    <Button variant="ghost" onClick={() => setEditing(copyOf(page))}>{t('duplicate')}</Button>
                    <Button variant="ghost" onClick={() => setEditing(page)}>{t('edit')}</Button>
                  </div>
                </div>
                {all.visitors + all.leads > 0 && (
                  <ul aria-label={t('bySource')} className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
                    {SOURCES.map((source) => ({ source, ...sum(own.filter((r) => r.source === source)) }))
                      .filter((r) => r.visitors + r.leads > 0)
                      .map((r) => (
                        <li key={r.source} className="flex items-center gap-2">
                          <LeadSourceIcon source={r.source} />
                          {t('leadsOf', { leads: r.leads, visitors: r.visitors })}
                        </li>
                      ))}
                  </ul>
                )}
                {page.test_id && page.content.b && (
                  <TestResults page={page} results={own} busy={busy === page.id} onChange={(values) => change(page, values)} />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {pages && <DomainBox saved={domain} onSaved={load} />}
    </div>
  )
}
