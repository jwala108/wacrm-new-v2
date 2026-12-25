'use client'

import { useCallback, useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Download, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Chip, Pick, Pill } from '@/components/drip/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { csvLine } from '@/lib/contacts/export-csv'
import type { Answer } from '@/lib/meta-pages/lead'
import type { MetaForm } from '@/lib/meta-pages/pages'
import { createClient } from '@/lib/supabase/client'
import { ask, Card, Field, OpenRow, SideSheet, Steps, type Page, type StepLine } from './parts'
import { questionLabel } from './use-lists'

/** One line of form_lead_history() (migration 130): a lead, or one "Bring old leads". */
interface Entry {
  id: string
  at: string
  kind: 'ok' | 'failed' | 'test' | 'old'
  lead_at: string | null
  form_id: string | null
  form_name: string | null
  via: 'hook' | 'check' | 'import'
  problem: 'bad_phone' | 'no_contact' | null
  typed_phone: string | null
  answers: Answer[] | null
  ad_name: string | null
  adset_name: string | null
  campaign_name: string | null
  platform: string | null
  consent: boolean | null
  template: string | null
  message_state: 'waiting' | 'sending' | 'sent' | 'failed' | 'no_consent' | null
  message_error: string | null
  message_due_at: string | null
  contact_id: string | null
  name: string | null
  phone: string | null
  stage: string | null
  owner: string | null
  call_at: string | null
  called_at: string | null
  automation: string | null
  found: number | null
  added: number | null
  known: number | null
  since: string | null
  until: string | null
  undone_at: string | null
}
interface History { today: number; failed: number; wait: number | null; rows: Entry[] }

const KINDS = ['all', 'ok', 'failed', 'test', 'old'] as const
const PAGE_SIZE = 50

export function HistoryView({ page, forms, onChanged }: { page: Page; forms: MetaForm[]; onChanged: () => void }) {
  const t = useTranslations('Settings.metaPages.history')
  const format = useFormatter()
  const [kind, setKind] = useState<(typeof KINDS)[number]>('all')
  const [formId, setFormId] = useState('')
  const [search, setSearch] = useState('')
  const [history, setHistory] = useState<History | null>(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<Entry | null>(null)

  const read = useCallback(async (limit: number, offset = 0) => {
    const { data, error } = await createClient().rpc('form_lead_history', {
      p_page_id: page.page_id, p_kind: kind, p_form_id: formId || null, p_search: search,
      p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone, p_limit: limit, p_offset: offset,
    })
    if (error) toast.error(t('failed'))
    return data as History | null
  }, [page.page_id, kind, formId, search, t])

  const load = useCallback(async () => {
    const data = await read(PAGE_SIZE)
    if (!data) return
    setHistory(data)
    setMore(data.rows.length === PAGE_SIZE)
  }, [read])

  useEffect(() => {
    const timer = setTimeout(() => void load(), search ? 300 : 0)
    return () => clearTimeout(timer)
  }, [load, search])

  async function showMore() {
    setBusy(true)
    const data = await read(PAGE_SIZE, history!.rows.length)
    setBusy(false)
    if (!data) return
    setHistory((now) => ({ ...data, rows: [...now!.rows, ...data.rows] }))
    setMore(data.rows.length === PAGE_SIZE)
  }

  async function download() {
    setBusy(true)
    const data = await read(5000)
    setBusy(false)
    if (!data) return
    const questions = [...new Set(data.rows.flatMap((row) => row.answers?.map((a) => a.name) ?? []))]
    const csv = [
      csvLine([...(['time', 'name', 'phone', 'form', 'result', 'stage', 'owner', 'ad', 'adset', 'campaign', 'platform'] as const).map((key) => t(`csv.${key}`)), ...questions.map((q) => questionLabel(q))]),
      ...data.rows.filter((row) => row.kind !== 'old').map((row) => csvLine([
        row.lead_at, row.name, row.phone ?? row.typed_phone, row.form_name, t(`kinds.${row.kind}`), row.stage, row.owner, row.ad_name, row.adset_name, row.campaign_name,
        platformName(row.platform), ...questions.map((q) => row.answers?.find((a) => a.name === q)?.value),
      ])),
    ]
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob(['\ufeff', ...csv], { type: 'text/csv;charset=utf-8' }))
    link.download = `form-leads-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  const when = (at: string) => {
    const date = new Date(at)
    return format.dateTime(date, date.toDateString() === new Date().toDateString() ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' })
  }
  if (!history) return <Loader2 className="mx-auto my-12 size-6 animate-spin text-muted-foreground" aria-label={t('loading')} />
  return (
    <Card>
      <dl className="grid grid-cols-3 gap-3 p-5">
        {([['today', history.today], ['failed', history.failed], ['wait', history.wait === null ? '–' : waitText(t, history.wait)]] as const).map(([key, value]) => (
          <div key={key} className="flex flex-col-reverse justify-end">
            <dt className="text-sm text-muted-foreground">{t(`numbers.${key}`)}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2.5 border-t border-border px-5 py-4">
        <div role="group" aria-label={t('show')} className="flex flex-wrap gap-2">
          {KINDS.map((k) => <Chip key={k} pressed={kind === k} onClick={() => setKind(k)}>{t(`kinds.${k}`)}</Chip>)}
        </div>
        <Input className="w-full basis-full sm:w-44 sm:basis-auto" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} aria-label={t('search')} />
        <Pick aria-label={t('form')} className="w-44 flex-1 sm:flex-none" value={formId} onChange={(e) => setFormId(e.target.value)}>
          <option value="">{t('allForms')}</option>
          {forms.map((form) => <option key={form.id} value={form.form_id}>{form.name}</option>)}
        </Pick>
        <Button variant="outline" disabled={busy || !history.rows.length} onClick={() => void download()}><Download />{t('download')}</Button>
      </div>
      {history.rows.length === 0 && <p className="border-t border-border px-5 py-6 text-sm text-muted-foreground">{t('nothing')}</p>}
      {history.rows.map((row) => (
        <OpenRow
          key={row.id}
          title={row.kind === 'old' ? t('oldLeads', { count: row.added ?? 0 }) : row.kind === 'test' ? t('testLead') : row.name || row.phone || row.typed_phone || t('noName')}
          text={[when(row.at), row.kind === 'old' ? null : row.form_name, row.problem && t(`problem.${row.problem}`), row.undone_at && t('undone')].filter(Boolean).join(' · ')}
          aside={row.kind === 'failed'
            ? <span className="rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-semibold text-red-700 dark:text-red-300">{t('kinds.failed')}</span>
            : <Pill tone={row.kind === 'ok' ? 'good' : 'plain'}>{t(`kinds.${row.kind}`)}</Pill>}
          onOpen={() => setOpen(row)}
        />
      ))}
      {more && (
        <div className="border-t border-border p-4 text-center">
          <Button variant="outline" disabled={busy} onClick={() => void showMore()}>{busy && <Loader2 className="animate-spin" />}{t('more')}</Button>
        </div>
      )}
      {open && <EntrySheet page={page} entry={open} when={when} onFixed={() => { setOpen(null); void load(); onChanged() }} onClose={() => setOpen(null)} />}
    </Card>
  )
}

const platformName = (platform: string | null) => (platform === 'ig' ? 'Instagram' : platform === 'fb' ? 'Facebook' : platform ?? '')

/** "2 sec", "3 min", "2 h" */
function waitText(t: ReturnType<typeof useTranslations<'Settings.metaPages.history'>>, seconds: number): string {
  const s = Math.max(0, seconds)
  return s < 60 ? t('waitIs.seconds', { count: Math.round(s) }) : s < 3600 ? t('waitIs.minutes', { count: Math.round(s / 60) }) : t('waitIs.hours', { count: Math.round(s / 3600) })
}

/** The way of one lead, step by step. */
function EntrySheet({ page, entry, when, onFixed, onClose }: { page: Page; entry: Entry; when: (at: string) => string; onFixed: () => void; onClose: () => void }) {
  const t = useTranslations('Settings.metaPages.history')
  const format = useFormatter()
  const [phone, setPhone] = useState(entry.typed_phone ?? '')
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState(false)

  async function fix() {
    setBusy(true)
    setWrong(false)
    const { ok, answer } = await ask('/api/meta-pages/fix', 'POST', { page_id: page.page_id, id: entry.id, phone })
    setBusy(false)
    if (ok) {
      toast.success(t('fixed'))
      onFixed()
    } else if (answer.error === 'bad_phone') setWrong(true)
    else toast.error(t('fixFailed'), { description: answer.message ?? undefined })
  }

  if (entry.kind === 'old') {
    const day = (at: string | null) => (at ? format.dateTime(new Date(at), { dateStyle: 'medium' }) : '')
    return (
      <SideSheet title={t('oldLeads', { count: entry.added ?? 0 })} sub={when(entry.at)} onClose={onClose} footer={<Button onClick={onClose}>{t('done')}</Button>}>
        <Steps steps={[
          { state: 'ok', title: t('found', { count: entry.found ?? 0 }), text: `${day(entry.since)} – ${day(entry.until)}` },
          { state: 'ok', title: t('cameIn', { count: entry.added ?? 0 }) },
          { state: 'ok', title: t('wereHere', { count: entry.known ?? 0 }) },
          ...(entry.undone_at ? [{ state: 'wait' as const, title: t('undone'), text: when(entry.undone_at) }] : []),
        ]} />
      </SideSheet>
    )
  }

  const failed = entry.kind === 'failed'
  const message: Record<NonNullable<Entry['message_state']>, StepLine['state']> = { waiting: 'wait', sending: 'wait', sent: 'ok', failed: 'no', no_consent: 'wait' }
  const steps: StepLine[] = [
    { state: 'ok', title: t('step.filled'), text: [entry.lead_at && when(entry.lead_at), platformName(entry.platform)].filter(Boolean).join(', ') },
    { state: 'ok', title: t(`step.via.${entry.via}`), text: entry.via === 'import' ? undefined : t('step.later', { time: waitText(t, (Date.parse(entry.at) - Date.parse(entry.lead_at ?? entry.at)) / 1000) }) },
    ...(failed ? [{ state: 'no' as const, title: t('step.notIn'), text: t(`problem.${entry.problem!}`) }]
      : entry.kind === 'test' ? [{ state: 'wait' as const, title: t('step.test'), text: t('step.testText') }]
        : [
            { state: 'ok' as const, title: t('step.in'), text: entry.stage ? t('step.stage', { stage: entry.stage }) : undefined },
            entry.owner ? { state: 'ok' as const, title: t('step.given', { name: entry.owner }) } : { state: 'wait' as const, title: t('step.nobody') },
            ...(entry.message_state ? [{
              state: message[entry.message_state], title: t(`step.message.${entry.message_state}`),
              text: [entry.template, entry.message_state === 'failed' ? entry.message_error : entry.message_state === 'waiting' && entry.message_due_at ? when(entry.message_due_at) : null].filter(Boolean).join(', '),
            }] : []),
            ...(entry.call_at ? [{ state: entry.called_at ? 'ok' as const : 'wait' as const, title: t(entry.called_at ? 'step.called' : 'step.call'), text: when(entry.called_at ?? entry.call_at) }] : []),
            ...(entry.automation ? [{ state: 'ok' as const, title: t('step.automation', { name: entry.automation }) }] : []),
          ]),
  ]
  const from = ([['ad', entry.ad_name], ['adset', entry.adset_name], ['campaign', entry.campaign_name], ['platform', platformName(entry.platform)]] as const).filter(([, value]) => value)

  return (
    <SideSheet
      title={entry.kind === 'test' ? t('testLead') : entry.name || entry.phone || t('noName')}
      sub={[when(entry.at), entry.form_name].filter(Boolean).join(' · ')}
      onClose={onClose}
      footer={<Button variant={failed ? 'outline' : 'default'} onClick={onClose}>{t('done')}</Button>}
    >
      {failed && (
        <form className="space-y-3 rounded-xl border border-border bg-muted/40 p-4" onSubmit={(e) => { e.preventDefault(); void fix() }}>
          <p className="text-sm font-semibold">{t(`problem.${entry.problem!}`)}</p>
          <Field label={t('phone')} hint={wrong ? undefined : t('phoneHint')}>
            <Input type="tel" value={phone} aria-invalid={wrong} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          {wrong && <p role="alert" className="text-sm text-[#b42828] dark:text-status-critical">{t('phoneWrong')}</p>}
          <Button type="submit" disabled={busy || !phone.trim()}>{busy && <Loader2 className="animate-spin" />}{t('fix')}</Button>
        </form>
      )}
      <Steps steps={steps} />
      {(entry.answers?.length ?? 0) > 0 && <Facts title={t('answers')} facts={entry.answers!.map((a) => [questionLabel(a.name), a.value])} />}
      {from.length > 0 && <Facts title={t('from')} facts={from.map(([key, value]) => [t(`csv.${key}`), value!])} />}
    </SideSheet>
  )
}

function Facts({ title, facts }: { title: string; facts: [string, string][] }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <dl className="space-y-2 text-sm">
        {facts.map(([name, value], i) => (
          <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
            <dt className="break-words text-muted-foreground">{name}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
