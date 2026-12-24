'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronLeft, ExternalLink, Image as ImageIcon, Megaphone, TriangleAlert, Users } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { ResultLegend, resultParts } from '@/components/dashboard/ads-card'
import { SplitBar } from '@/components/dashboard/chart-parts'
import { CostBox } from '@/components/dashboard/cost-box'
import { PeriodPicker, usePeriod } from '@/components/dashboard/period-picker'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAdReport } from '@/hooks/use-ad-report'
import { useAuth } from '@/hooks/use-auth'
import {
  addUp,
  cheapestKey,
  judgeCost,
  REPORT_VIEWS,
  reportRows,
  type AdReport,
  type ReportRow,
  type ReportView,
} from '@/lib/ads/report'
import { percent } from '@/lib/dashboard/board'
import { periodParam } from '@/lib/dashboard/period'
import { APP_FORMAT_LOCALE } from '@/lib/i18n/format-locale'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

/** Cost columns shown at once; the rest come up when their stage is picked. */
const COLUMNS = 3
const ACCESS_URL = 'https://business.facebook.com/latest/settings/ad_accounts'

const LOOK = {
  campaign: { icon: Megaphone, className: 'bg-primary-soft text-primary', weight: 'font-semibold' },
  adset: { icon: Users, className: 'bg-[#257de0]/12 text-[#1f5fb8] dark:text-[#7db4f5]', weight: 'font-medium' },
  ad: { icon: ImageIcon, className: 'bg-muted text-muted-foreground', weight: 'font-medium' },
}

export default function AdReportPage() {
  return (
    <Suspense fallback={null}>
      <TooltipProvider>
        <AdReportScreen />
      </TooltipProvider>
    </Suspense>
  )
}

function AdReportScreen() {
  const t = useTranslations('Dashboard.ads')
  const period = usePeriod()
  const { report, failed, reload } = useAdReport(period)

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href={`/dashboard?range=${periodParam(period)}`} className="inline-flex items-center text-sm font-medium text-primary hover:underline">
            <ChevronLeft className="size-4" aria-hidden />
            {t('back')}
          </Link>
          <h2 className="text-lg font-semibold tracking-tight">{t('title')}</h2>
        </div>
        <PeriodPicker />
      </div>
      {report ? (
        <Report report={report} />
      ) : failed ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-16">
          <p className="text-sm text-muted-foreground">{t('loadFailed')}</p>
          <Button variant="outline" size="sm" onClick={reload}>{t('retry')}</Button>
        </div>
      ) : (
        <>
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </>
      )}
    </div>
  )
}

function Report({ report }: { report: AdReport }) {
  const t = useTranslations('Dashboard.ads')
  const { defaultCurrency, canEditSettings } = useAuth()
  const [view, setView] = useState<ReportView>('all')
  const [picked, setPicked] = useState<string | null>(null)
  const [shut, setShut] = useState<string[]>([])
  const [targets, setTargets] = useState(() => new Map(report.stages.map((s) => [s.id, s.target])))

  const { stages, ads } = report
  const all = addUp(ads)
  const currency = report.currency ?? defaultCurrency
  const money = (value: number) =>
    new Intl.NumberFormat(APP_FORMAT_LOCALE, {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: value > 0 && value < 10 ? 2 : 0,
    }).format(value)
  const symbol =
    new Intl.NumberFormat(APP_FORMAT_LOCALE, { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')
      ?.value ?? currency

  const one = stages.findIndex((s) => s.id === picked)
  const columns = one >= 0 ? [one] : stages.map((_, i) => i).slice(0, COLUMNS)

  const costOf = (row: Pick<ReportRow, 'spend' | 'paidFor'>, stage: number) => {
    if (row.spend === null) return { text: '–', over: false }
    const count = row.paidFor[stage] ?? 0
    const verdict = judgeCost(row.spend, count, targets.get(stages[stage].id) ?? null)
    return {
      text: count > 0 ? money(row.spend / count) : verdict === 'early' ? t('early') : t('noneYet'),
      over: verdict === 'over',
    }
  }
  const reached = (row: Pick<ReportRow, 'leads' | 'reached'>, stage: number) =>
    stage === 0
      ? t('leadCount', { count: row.leads })
      : t('reached', { count: row.reached[stage] ?? 0, percent: percent(row.reached[stage] ?? 0, row.leads) })

  async function saveTarget(id: string, target: number | null) {
    const { data, error } = await createClient().from('lead_stages').update({ target_cost: target }).eq('id', id).select('id')
    if (error || !data?.length) {
      toast.error(t('targetFailed'))
      return false
    }
    setTargets((prev) => new Map(prev).set(id, target))
    return true
  }

  const rows = reportRows(ads, view)
  const compared = view === 'all' ? rows.filter((r) => r.kind === 'ad') : rows
  const cheapest = cheapestKey(compared, one >= 0 ? one : Math.min(COLUMNS, stages.length) - 1)
  const shown = rows.filter((r) => !r.parents.some((p) => shut.includes(p)))
  const most = Math.max(...rows.map((r) => r.leads), 1)
  const showSpend = all.spend !== null

  return (
    <>
      {report.spend !== 'ok' ? (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl bg-status-warning/12 px-4 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            {t(`spendState.${report.spend}`)}{' '}
            {report.spend === 'access' ? (
              <a href={ACCESS_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                {t('openMeta')}
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            ) : report.spend === 'token' || report.spend === 'not_connected' ? (
              <Link href="/settings?tab=whatsapp" className="font-medium text-primary hover:underline">{t('openWhatsapp')}</Link>
            ) : null}
          </p>
        </div>
      ) : null}

      <section aria-label={t('totals')} className="grid grid-cols-2 gap-3.5 md:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))]">
        <div className="flex flex-col gap-2 rounded-xl bg-card px-4 py-3.5 ring-1 ring-foreground/10">
          <span className="text-[13px] text-muted-foreground">{t('spent')}</span>
          <strong className="text-2xl leading-none font-semibold tracking-tight tabular-nums">
            {all.spend === null ? '–' : money(all.spend)}
          </strong>
          <span className="text-xs text-muted-foreground">{t('leadCount', { count: all.leads })}</span>
        </div>
        {stages.map((s, i) => {
          const cost = costOf(all, i)
          return (
            <CostBox
              key={s.id}
              stage={s.name}
              cost={cost.text}
              over={cost.over}
              note={reached(all, i)}
              symbol={symbol}
              target={targets.get(s.id) ?? null}
              canEdit={canEditSettings}
              picked={picked === s.id}
              onPick={() => setPicked(picked === s.id ? null : s.id)}
              onTarget={(target) => saveTarget(s.id, target)}
            />
          )
        })}
      </section>

      <section aria-label={t('title')} className="flex flex-col gap-3 rounded-xl bg-card px-4 py-4 text-sm ring-1 ring-foreground/10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs value={view} onValueChange={(v) => setView(v as ReportView)}>
            <TabsList aria-label={t('viewLabel')}>
              {REPORT_VIEWS.map((v) => (
                <TabsTrigger key={v} value={v} className="px-3 text-[13px]">{t(`view.${v}`)}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <span className="text-[13px] font-semibold">{t('costPer')}</span>
            <Tabs value={picked ?? 'all'} onValueChange={(v) => setPicked(v === 'all' ? null : (v as string))} className="max-w-full overflow-x-auto">
              <TabsList aria-label={t('costPer')}>
                <TabsTrigger value="all" className="px-3 text-[13px]">{t('allStages')}</TabsTrigger>
                {stages.map((s) => (
                  <TabsTrigger key={s.id} value={s.id} className="px-3 text-[13px]">{s.name}</TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="py-16 text-center text-muted-foreground">{t('empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] table-fixed border-collapse" data-testid="ad-report">
              <colgroup>
                <col className="w-[270px]" />
                <col />
                <col className="w-[84px]" />
                {columns.map((i) => <col key={i} className="w-[136px]" />)}
              </colgroup>
              <thead>
                <tr className="text-xs text-muted-foreground *:pb-2 *:font-normal">
                  <th className="text-left">{t(`first.${view}`)}</th>
                  <th className="text-left">{t('result')}</th>
                  <th className="text-right">{t('spentShort')}</th>
                  {columns.map((i) => (
                    <th key={i} className="truncate pl-3 text-right">{t('perStage', { stage: stages[i].name })}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const look = LOOK[row.kind]
                  const folds = view === 'all' && row.kind !== 'ad'
                  const open = !shut.includes(row.key)
                  const sub =
                    row.kind === 'ad'
                      ? (row.ads[0].body ?? row.ads[0].headline ?? t('noLeadsYet'))
                      : row.kind === 'campaign'
                        ? t('adsets', { count: new Set(row.ads.map((a) => a.adset?.id)).size })
                        : view === 'all'
                          ? t('adCount', { count: row.ads.length })
                          : (row.ads[0].campaign?.name ?? t('unknown.campaign'))
                  const name = row.name ?? t(`unknown.${row.kind}`)
                  const title = (
                    <>
                      <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', look.className)}>
                        <look.icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1 text-left leading-snug">
                        <span className="flex items-baseline gap-1.5">
                          <span className={cn('truncate', look.weight)} title={name}>{name}</span>
                          {row.key === cheapest ? <span className="shrink-0 text-xs text-muted-foreground">{t('cheapest')}</span> : null}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground" title={sub}>{sub}</span>
                      </span>
                    </>
                  )
                  const indent = { paddingLeft: 4 + row.depth * 17 }
                  return (
                    <tr key={row.key} data-kind={row.kind} className={cn('h-15 border-t border-border/70', folds && row.depth === 0 && 'bg-primary/3')}>
                      <td className="pr-3">
                        {folds ? (
                          <button
                            type="button"
                            aria-expanded={open}
                            onClick={() => setShut(open ? [...shut, row.key] : shut.filter((k) => k !== row.key))}
                            style={indent}
                            className="flex w-full items-center gap-2.5 rounded-lg py-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            {title}
                            <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', !open && '-rotate-90')} aria-hidden />
                          </button>
                        ) : (
                          <div style={indent} className="flex items-center gap-2.5 py-1.5">{title}</div>
                        )}
                      </td>
                      <td>
                        {row.leads ? (
                          <SplitBar className="h-5" width={Math.max(8, percent(row.leads, most))} parts={resultParts(row, t)} />
                        ) : (
                          <span className="text-xs text-muted-foreground">{t('noLeadsYet')}</span>
                        )}
                      </td>
                      <td className="text-right leading-snug">
                        <span className="text-[15px] tabular-nums">{row.spend === null ? '–' : money(row.spend)}</span>
                        {showSpend && row.spend !== null ? (
                          <span className="block text-xs text-muted-foreground tabular-nums">{percent(row.spend, all.spend ?? 0)}%</span>
                        ) : null}
                      </td>
                      {columns.map((i) => {
                        const cost = costOf(row, i)
                        return (
                          <td key={i} className="pl-3 text-right leading-snug whitespace-nowrap">
                            <strong
                              data-over={cost.over}
                              className={cn(
                                'inline-block rounded-md text-[15px] font-semibold tabular-nums',
                                cost.over && 'bg-status-critical/15 px-2 text-[#b42828] dark:text-status-critical',
                              )}
                            >
                              {cost.text}
                            </strong>
                            <span className="block text-xs text-muted-foreground tabular-nums">{reached(row, i)}</span>
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap justify-between gap-x-6 gap-y-1.5">
          <ResultLegend />
          <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-2.5 rounded-[3px] bg-status-critical/40" aria-hidden />
            {t('overTarget')}
          </p>
        </div>
      </section>
    </>
  )
}
