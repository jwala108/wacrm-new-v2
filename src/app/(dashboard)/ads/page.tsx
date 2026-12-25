'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { CircleCheck, ExternalLink, Settings2, TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { AdSettingsDialog, putAdSettings } from '@/components/ads/ad-settings-dialog'
import { AdTabs } from '@/components/ads/ad-tabs'
import { BudgetDialog, SwitchDialog, useAdChange } from '@/components/ads/change-dialogs'
import { PeriodPicker, usePeriod } from '@/components/dashboard/period-picker'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAdReport } from '@/hooks/use-ad-report'
import { useAdsNow } from '@/hooks/use-ads-now'
import { useAuth } from '@/hooks/use-auth'
import { LEVELS, type AdEntity, type EntityState, type Level } from '@/lib/ads/control'
import { adMoney, currencySymbol } from '@/lib/ads/money'
import { addUp, judgeCost, reportRows } from '@/lib/ads/report'
import type { Days } from '@/lib/dashboard/period'
import { cn } from '@/lib/utils'

const STATE_LOOK: Record<EntityState, string> = {
  running: 'text-[#137333] dark:text-status-good',
  off: 'text-muted-foreground',
  parentOff: 'text-muted-foreground',
  review: 'text-[#8a5a00] dark:text-status-warning',
  rejected: 'font-medium text-[#b42828] dark:text-status-critical',
  problem: 'font-medium text-[#b42828] dark:text-status-critical',
}
const BAD = new Set<EntityState>(['rejected', 'problem'])
const manager = (account: string) => `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${account}`

export default function AdsPage() {
  return (
    <Suspense fallback={null}>
      <Ads />
    </Suspense>
  )
}

function Ads() {
  const t = useTranslations('Ads')
  const period = usePeriod()
  const { canEditSettings } = useAuth()
  const { ads, failed, stale, reload, putEntity, putSettings } = useAdsNow(period)
  const [settingUp, setSettingUp] = useState(false)
  const ready = ads?.state === 'ok' && ads.account ? { ...ads, account: ads.account } : null

  return (
    <div>
      <AdTabs>
        {ready ? (
          <span className="hidden items-center gap-1.5 px-2 text-sm text-muted-foreground lg:inline-flex">
            <CircleCheck className="size-4 text-status-good" aria-hidden />
            {ready.account.name}
          </span>
        ) : null}
        <PeriodPicker />
        {ready && canEditSettings ? (
          <Button variant="outline" size="icon" aria-label={t('settings.title')} title={t('settings.title')} onClick={() => setSettingUp(true)}>
            <Settings2 className="size-4" />
          </Button>
        ) : null}
      </AdTabs>
      {ready ? (
        <>
          <Screen
            ads={ready} days={period} stale={stale} onEntity={putEntity}
            onAllow={canEditSettings ? () => setSettingUp(true) : null}
          />
          {settingUp ? (
            <AdSettingsDialog
              settings={ready.settings}
              symbol={currencySymbol(ready.account.currency)}
              total={adMoney(ready.account.currency)(ready.dailyTotal)}
              onSaved={putSettings}
              onClose={() => setSettingUp(false)}
            />
          ) : null}
        </>
      ) : ads ? (
        <NotReady ads={ads} onDone={reload} />
      ) : failed ? (
        <NotReady ads={null} onDone={reload} />
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-16 w-96 max-w-full" />
          <Skeleton className="h-80" />
        </div>
      )}
    </div>
  )
}

function NotReady({ ads, onDone }: { ads: ReturnType<typeof useAdsNow>['ads']; onDone: () => void }) {
  const t = useTranslations('Ads')
  const { canEditSettings } = useAuth()
  const state = ads?.state === 'choose' && !ads.choices.length ? 'access' : (ads?.state ?? 'failed')

  async function choose(id: string) {
    if (await putAdSettings({ ad_account_id: id })) onDone()
    else toast.error(t('settings.failed'))
  }

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center text-sm">
      <p className="text-muted-foreground">{t(`notReady.${state as 'access'}`)}</p>
      {state === 'choose' && canEditSettings ? (
        <ul className="w-full space-y-2">
          {ads?.choices.map((a) => (
            <li key={a.id}>
              <Button variant="outline" className="w-full justify-between" onClick={() => void choose(a.id)}>
                <span className="truncate">{a.name}</span>
                <span className="text-muted-foreground">{a.id}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : state === 'not_connected' || state === 'token' ? (
        <Button variant="outline" nativeButton={false} render={<Link href="/settings?tab=whatsapp" />}>{t('openWhatsapp')}</Button>
      ) : state === 'access' ? (
        <Button variant="outline" nativeButton={false} render={<a href="https://business.facebook.com/latest/settings/ad_accounts" target="_blank" rel="noopener noreferrer" />}>
          {t('openMeta')}
          <ExternalLink className="size-3.5" aria-hidden />
        </Button>
      ) : null}
      {state === 'choose' ? null : <Button variant="ghost" size="sm" onClick={onDone}>{t('retry')}</Button>}
    </div>
  )
}

function Screen({ ads, days, stale, onEntity, onAllow }: {
  ads: NonNullable<ReturnType<typeof useAdsNow>['ads']> & { account: { id: string; name: string; currency: string; active: boolean } }
  days: Days
  stale: boolean
  onEntity: (entity: AdEntity) => void
  /** Null for people who may not change ads. */
  onAllow: (() => void) | null
}) {
  const t = useTranslations('Ads')
  const { report } = useAdReport(days)
  const [level, setLevel] = useState<Level>('campaign')
  const [switching, setSwitching] = useState<AdEntity | null>(null)
  const [paying, setPaying] = useState<AdEntity | null>(null)
  const [reading, setReading] = useState<AdEntity[] | null>(null)
  const { account, entities, spend, settings } = ads
  const money = adMoney(account.currency)
  const symbol = currencySymbol(account.currency)
  const changer = useAdChange({ money, onEntity })

  // The step after the first is the one that says a lead is any good.
  const step = report ? Math.min(1, report.stages.length - 1) : -1
  const stage = report?.stages[step]
  const rows = new Map(report ? (['campaigns', 'adsets', 'ads'] as const).flatMap((v) => reportRows(report.ads, v)).map((r) => [r.key, r]) : [])
  const all = report ? addUp(report.ads) : null
  const spent = spend ? entities.filter((e) => e.level === 'campaign').reduce((n, e) => n + (spend[`campaign:${e.id}`] ?? 0), 0) : null
  const qualified = step >= 0 ? (all?.reached[step] ?? 0) : 0
  const perStage = (cost: number | null, count: number) => {
    if (cost === null || !stage) return { text: '–', over: false }
    return { text: count ? money(cost / count) : t('noneYet'), over: judgeCost(cost, count, stage.target) === 'over' }
  }
  const total = perStage(spent, qualified)

  const rejected = entities.filter((e) => e.level === 'ad' && e.state === 'rejected')
  const running = entities.some((e) => e.level === 'ad' && e.state === 'running')
  const list = entities
    .filter((e) => e.level === level)
    .sort((a, b) => Number(b.on) - Number(a.on) || (spend?.[`${b.level}:${b.id}`] ?? 0) - (spend?.[`${a.level}:${a.id}`] ?? 0))
  const nameOf = (id: string | null) => entities.find((e) => e.id === id)?.name

  const figure = (label: string, value: string, note: string, over = false) => (
    <div>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn('text-3xl font-semibold tracking-tight tabular-nums', over && 'text-[#b42828] dark:text-status-critical')}>{value}</p>
      <p className="text-[13px] text-muted-foreground">{note}</p>
    </div>
  )

  return (
    <div className={cn('space-y-7 transition-opacity', stale && 'opacity-60')} aria-busy={stale}>
      {!account.active ? (
        <Strip text={<strong>{t('accountStopped')}</strong>}>
          <a href={manager(account.id)} target="_blank" rel="noopener noreferrer" className="font-semibold hover:underline">{t('openMeta')}</a>
        </Strip>
      ) : null}
      {rejected.length ? (
        <Strip
          text={
            <>
              <strong>{rejected.length === 1 ? t('rejectedOne', { name: rejected[0].name }) : t('rejectedMany', { count: rejected.length })}</strong>{' '}
              {running ? <span className="text-foreground">{t('othersRun')}</span> : null}
            </>
          }
        >
          <button type="button" className="font-semibold hover:underline" onClick={() => setReading(rejected)}>{t('seeWhy')}</button>
        </Strip>
      ) : null}

      <section aria-label={t('figures')} className="flex flex-wrap gap-x-16 gap-y-4">
        {spent === null ? null : figure(t('spent'), money(spent), t('inPeriod'))}
        {figure(t('leads'), all ? String(all.leads) : '–', t('fromAds'))}
        {stage && spent !== null
          ? figure(t('perStage', { stage: stage.name }), total.text, stage.target ? t('target', { amount: money(stage.target) }) : t('noTarget'), total.over)
          : null}
      </section>

      <section aria-label={t('title')} className="text-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <Tabs value={level} onValueChange={(v) => setLevel(v as Level)}>
            <TabsList aria-label={t('show')}>
              {LEVELS.map((l) => <TabsTrigger key={l} value={l} className="px-3 text-[13px]">{t(`levels.${l}`)}</TabsTrigger>)}
            </TabsList>
          </Tabs>
          <a href={manager(account.id)} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">{t('newAd')}</a>
        </div>
        {onAllow && !settings.can_change ? (
          <p className="mb-3 rounded-lg bg-muted px-3 py-2 text-muted-foreground">
            {t('changesOff')}{' '}
            <button type="button" onClick={onAllow} className="font-medium text-primary hover:underline">{t('allow')}</button>
          </p>
        ) : null}
        {list.length === 0 ? (
          <p className="border-t border-border py-16 text-center text-muted-foreground">{t('empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse" data-testid="ads-now">
              <thead>
                <tr className="text-[13px] text-muted-foreground *:px-2 *:pb-2 *:font-normal *:whitespace-nowrap">
                  {onAllow ? <th className="w-14 pl-0!"><span className="sr-only">{t('onOff')}</span></th> : null}
                  <th className="text-left">{t(`level.${level}`)}</th>
                  {spend && level !== 'ad' ? <th className="text-right">{t('perDay')}</th> : null}
                  {spend ? <th className="hidden text-right sm:table-cell">{t('spent')}</th> : null}
                  <th className="hidden text-right sm:table-cell">{t('leads')}</th>
                  {spend && stage ? <th className="text-right">{t('per', { stage: stage.name })}</th> : null}
                </tr>
              </thead>
              <tbody>
                {list.map((e) => {
                  const key = `${e.level}:${e.id}`
                  const row = rows.get(key)
                  const cost = perStage(spend ? (spend[key] ?? 0) : null, row?.reached[step] ?? 0)
                  const amount = e.budget !== null ? money(e.budget) : e.lifetime !== null ? t('wholeLife', { amount: money(e.lifetime) }) : '–'
                  return (
                    <tr key={e.id} data-state={e.state} className="h-16 border-t border-border *:px-2">
                      {onAllow ? (
                        <td className="pl-0!">
                          <Switch
                            checked={e.on}
                            disabled={!settings.can_change || changer.saving}
                            onCheckedChange={() => setSwitching(e)}
                            aria-label={t('switch', { name: e.name })}
                          />
                        </td>
                      ) : null}
                      <td className="max-w-64 leading-snug">
                        <span className="block truncate font-medium" title={e.name}>{e.name}</span>
                        <span className={cn('block truncate text-[13px]', STATE_LOOK[e.state])}>
                          {BAD.has(e.state) ? (
                            <button type="button" className="hover:underline" onClick={() => setReading([e])}>{t(`state.${e.state}`)}</button>
                          ) : (
                            t(`state.${e.state}`)
                          )}
                          {level === 'campaign' ? null : (
                            <span className="font-normal text-muted-foreground">, {nameOf(level === 'ad' ? e.adsetId : e.campaignId)}</span>
                          )}
                        </span>
                      </td>
                      {spend && level !== 'ad' ? (
                        <td className="text-right tabular-nums">
                          {e.budget !== null && onAllow && settings.can_change ? (
                            <button
                              type="button"
                              onClick={() => setPaying(e)}
                              aria-label={t('changeBudget', { name: e.name })}
                              className="border-b border-foreground/40 hover:border-primary hover:text-primary"
                            >
                              {amount}
                            </button>
                          ) : amount}
                        </td>
                      ) : null}
                      {spend ? <td className="hidden text-right tabular-nums sm:table-cell">{money(spend[key] ?? 0)}</td> : null}
                      <td className="hidden text-right tabular-nums sm:table-cell">{report ? (row?.leads ?? 0) : '–'}</td>
                      {spend && stage ? (
                        <td className={cn('text-right font-semibold whitespace-nowrap tabular-nums', cost.over && 'text-[#b42828] dark:text-status-critical', !row?.reached[step] && !cost.over && 'font-normal text-muted-foreground')}>
                          {cost.text}
                        </td>
                      ) : null}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {switching ? <SwitchDialog key={switching.id} {...changer} entity={switching} entities={entities} money={money} onClose={() => setSwitching(null)} /> : null}
      {paying ? <BudgetDialog key={paying.id} {...changer} entity={paying} symbol={symbol} money={money} onClose={() => setPaying(null)} /> : null}
      <Dialog open={reading !== null} onOpenChange={(open) => !open && setReading(null)}>
        <DialogContent className="max-h-[80vh] gap-5 overflow-y-auto p-6 sm:max-w-md">
          <DialogHeader><DialogTitle>{t('why')}</DialogTitle></DialogHeader>
          {reading?.map((e) => (
            <div key={e.id} className="space-y-1">
              <p className="font-medium">{e.name}</p>
              <p className="whitespace-pre-line text-muted-foreground">{e.why ?? t('whyUnknown')}</p>
            </div>
          ))}
          <Button nativeButton={false} render={<a href={manager(account.id)} target="_blank" rel="noopener noreferrer" />}>
            {t('fixInMeta')}
            <ExternalLink className="size-3.5" aria-hidden />
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Strip({ text, children }: { text: React.ReactNode; children: React.ReactNode }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 rounded-lg bg-status-critical/10 px-4 py-3 text-sm text-[#b42828] dark:text-status-critical">
      <p className="flex items-start gap-2"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{text}</span></p>
      {children}
    </div>
  )
}
