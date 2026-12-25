'use client'

import { Fragment, useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Download } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Skeleton } from '@/components/dashboard/skeleton'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { FORM_COLUMNS, formValue, sortForms, totalOf, type FormColumn, type FormReport, type FormRow } from '@/lib/ads/form-report'
import { adMoney } from '@/lib/ads/money'
import { csvLine } from '@/lib/contacts/export-csv'
import { browserTimeZone, percent } from '@/lib/dashboard/board'
import type { Days } from '@/lib/dashboard/period'
import { cn } from '@/lib/utils'

/** Ads > Reports > Forms: what each lead form brought and cost. */
export function FormsReport({ days: { from, to } }: { days: Days }) {
  const t = useTranslations('Dashboard.ads')
  const tf = useTranslations('Dashboard.ads.forms')
  const { defaultCurrency } = useAuth()
  const query = new URLSearchParams({ from, to, tz: browserTimeZone() }).toString()
  const [loaded, setLoaded] = useState<{ query: string; report: FormReport | null } | null>(null)
  const [sort, setSort] = useState<{ by: FormColumn; turned: boolean }>({ by: 'leads', turned: false })
  const [open, setOpen] = useState<string[]>([])

  useEffect(() => {
    const abort = new AbortController()
    fetch(`/api/ads/forms?${query}`, { signal: abort.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        setLoaded({ query, report: await res.json() })
      })
      .catch(() => !abort.signal.aborted && setLoaded({ query, report: null }))
    return () => abort.abort()
  }, [query])

  if (loaded?.query !== query) return <Skeleton className="h-64 w-full" />
  const { report } = loaded
  if (!report) return <p className="py-16 text-center text-muted-foreground">{t('loadFailed')}</p>

  const money = adMoney(report.currency ?? defaultCurrency)
  const columns = FORM_COLUMNS.filter((c) => (c !== 'qualified' || report.qualified_stage) && (report.spend !== 'hidden' || !['spent', 'per_lead', 'per_customer'].includes(c)))
  const label = (c: FormColumn) => (c === 'qualified' ? report.qualified_stage! : tf(c))
  const rows = sortForms(report.forms, sort.by, sort.turned)
  const total = totalOf(rows)
  const minutes = (value: number) =>
    value < 60 ? tf('minutes', { count: Math.max(1, Math.round(value)) }) : value < 1440 ? tf('hours', { count: Math.round(value / 60) }) : tf('days', { count: Math.round(value / 1440) })
  const show = (row: Omit<FormRow, 'ads'>, column: FormColumn) => {
    const value = formValue(row, column)
    if (value === null) return column === 'per_customer' && row.spent !== null ? t('noneYet') : '–'
    if (column === 'answer') return minutes(value)
    return column === 'spent' || column === 'per_lead' || column === 'per_customer' ? money(value) : String(value)
  }

  function download() {
    const line = (form: string, ad: string, row: Omit<FormRow, 'ads'>) =>
      csvLine([form, ad, ...columns.map((c) => { const v = formValue(row, c); return v === null ? '' : String(Math.round(v * 100) / 100) })])
    const csv = [
      csvLine([tf('form'), tf('ad'), ...columns.map((c) => (c === 'answer' ? `${label(c)} (${tf('minutesUnit')})` : label(c)))]),
      ...rows.flatMap((row) => [line(row.name ?? row.id, '', row), ...row.ads.map((ad) => line(row.name ?? row.id, ad.name ?? ad.id, ad))]),
    ]
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob(['\ufeff', ...csv], { type: 'text/csv;charset=utf-8' }))
    link.download = `forms-${from}-${to}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  const cells = (row: Omit<FormRow, 'ads'>, bare = false) =>
    columns.map((c) => (
      <td key={c} className={cn('flex justify-between gap-4 py-1 tabular-nums md:table-cell md:py-2.5 md:pl-4 md:text-right', bare && c === 'answer' && 'max-md:hidden')}>
        <span className="text-muted-foreground md:hidden">{label(c)}</span>
        <span className="whitespace-nowrap">
          {bare && c === 'answer' ? '' : show(row, c)}
          {c === 'qualified' && row.leads > 0 && <span className="ml-1.5 text-muted-foreground">{percent(row.qualified, row.leads)}%</span>}
        </span>
      </td>
    ))

  return (
    <>
      {report.spend !== 'ok' && <p role="status" className="rounded-lg bg-status-warning/12 px-3 py-2">{t(`spendState.${report.spend}`)}</p>}
      {rows.length === 0 ? (
        <p className="py-16 text-center text-muted-foreground">{tf('empty')}</p>
      ) : (
        <>
          <div className="flex items-center justify-end gap-2">
            <select
              aria-label={tf('sortBy')}
              value={sort.by}
              onChange={(e) => setSort({ by: e.target.value as FormColumn, turned: false })}
              className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-muted px-2 md:hidden"
            >
              {columns.map((c) => <option key={c} value={c}>{tf('sort', { name: label(c) })}</option>)}
            </select>
            <Button variant="outline" size="sm" onClick={download}><Download />{tf('download')}</Button>
          </div>
          <table className="block w-full border-collapse md:table" data-testid="forms-report">
            <thead className="hidden md:table-header-group">
              <tr className="text-xs text-muted-foreground">
                <th className="pb-2 text-left font-normal">{tf('form')}</th>
                {columns.map((c) => {
                  const on = sort.by === c
                  const low = (c === 'per_lead' || c === 'per_customer' || c === 'answer') !== (on && sort.turned)
                  return (
                    <th key={c} aria-sort={on ? (low ? 'ascending' : 'descending') : undefined} className="pb-2 pl-4 text-right font-normal">
                      <button
                        type="button"
                        onClick={() => setSort({ by: c, turned: on && !sort.turned })}
                        className={cn('inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground', on && 'font-medium text-foreground')}
                      >
                        {label(c)}
                        {on && (low ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody className="block md:table-row-group">
              {rows.map((row) => {
                const shown = open.includes(row.id)
                return (
                  <Fragment key={row.id}>
                    <tr className="block border-t border-border/70 py-2.5 md:table-row md:py-0">
                      <th scope="row" className="block py-1 text-left font-medium md:table-cell md:py-2.5">
                        {row.ads.length ? (
                          <button
                            type="button"
                            aria-expanded={shown}
                            onClick={() => setOpen(shown ? open.filter((id) => id !== row.id) : [...open, row.id])}
                            className="flex max-w-full items-center gap-1.5 text-left hover:text-primary"
                          >
                            <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', !shown && '-rotate-90')} aria-hidden />
                            <span className="break-words">{row.name}</span>
                          </button>
                        ) : <span className="pl-5.5">{row.name}</span>}
                      </th>
                      {cells(row)}
                    </tr>
                    {shown && row.ads.map((ad) => (
                      <tr key={ad.id} className="block bg-muted/40 px-3 py-2 md:table-row md:p-0">
                        <th scope="row" className="block py-1 text-left font-normal md:table-cell md:py-2 md:pl-5.5">{ad.name ?? t('unknown.ad')}</th>
                        {cells(ad, true)}
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
              <tr className="block border-t border-border py-2.5 font-semibold md:table-row md:py-0">
                <th scope="row" className="block py-1 text-left md:table-cell md:py-2.5 md:pl-5.5">{tf('all')}</th>
                {cells(total, true)}
              </tr>
            </tbody>
          </table>
        </>
      )}
      <p className="text-xs text-muted-foreground">{tf('note')}</p>
    </>
  )
}
