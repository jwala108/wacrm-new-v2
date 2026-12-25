'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ChevronRight, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Pick } from '@/components/drip/parts'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import type { LeadSource } from '@/lib/contacts/lead-source'
import { createClient } from '@/lib/supabase/client'
import { Card, SectionHead, SettingRow, SwitchRow } from './parts'

interface Counts { leads: number; got: number; on_way: number; todo: number; handled: number }
interface Line extends Counts { key: string; name: string | null; kind: 'form' | 'landing' | 'source'; wrong: number; outside: number }
/** The answer of message_status() (migration 135). */
export interface MessageStatus { all: Counts; outside: number; lines: Line[] }

export async function readMessageStatus() {
  const { data } = await createClient().rpc('message_status')
  return data as MessageStatus | null
}

const COLUMNS = 'unmessaged_owner_days, unmessaged_admin_days, retry_form_messages'
interface Reminders { unmessaged_owner_days: number; unmessaged_admin_days: number; retry_form_messages: boolean }

/** Did every lead get a message? One line for each form, and for the rest. */
export function StatusView({ onHistory }: { onHistory: () => void }) {
  const t = useTranslations('Settings.metaPages.status')
  const tSource = useTranslations('Contacts.sources')
  const { accountId } = useAuth()
  const router = useRouter()
  const [status, setStatus] = useState<MessageStatus | null>(null)
  const [reminders, setReminders] = useState<Reminders | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    if (!accountId) return
    const [counted, saved] = await Promise.all([readMessageStatus(), createClient().from('accounts').select(COLUMNS).eq('id', accountId).single()])
    setStatus(counted)
    setReminders(saved.data)
    setFailed(!counted || !saved.data)
  }, [accountId])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  async function save(next: Partial<Reminders>) {
    const before = reminders!
    setReminders({ ...before, ...next })
    const { error } = await createClient().from('accounts').update(next).eq('id', accountId!)
    if (!error) return
    setReminders(before)
    toast.error(t('saveFailed'))
  }

  if (failed) return <p role="alert" className="text-sm text-muted-foreground">{t('loadFailed')}</p>
  if (!status || !reminders) return <Loader2 className="mx-auto my-12 size-6 animate-spin text-muted-foreground" aria-label={t('loading')} />

  const open = (source?: string) => router.push(`/tasks?tab=unmessaged${source ? `&source=${encodeURIComponent(source)}` : ''}`)
  const nameOf = (line: Line) => line.name ?? (tSource.has(line.key as LeadSource) ? tSource(line.key as LeadSource) : line.key)
  const list = (lines: Line[]) => lines.map((line) => (
    <div key={line.key} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border px-5 py-3.5">
      <div className="min-w-0 flex-1 basis-60">
        <p className="truncate text-sm font-medium">{nameOf(line)}</p>
        <p className="text-sm text-muted-foreground">
          {[
            t('line', { leads: line.leads, got: line.got }), line.on_way > 0 && t('lineWay', { count: line.on_way }),
            line.handled > 0 && t('lineHandled', { count: line.handled }), line.wrong + line.outside > 0 && t('lineWrong', { count: line.wrong + line.outside }),
          ].filter(Boolean).join(' · ')}
        </p>
        {line.leads > 0 && (
          <span aria-hidden className="mt-2 flex h-1.5 max-w-72 overflow-hidden rounded-full bg-muted">
            <span className="bg-emerald-500" style={{ width: `${(line.got / line.leads) * 100}%` }} />
            <span className="bg-amber-500" style={{ width: `${(line.todo / line.leads) * 100}%` }} />
          </span>
        )}
      </div>
      {line.todo > 0
        ? <Button variant="outline" onClick={() => open(line.key)}>{t('notSent', { count: line.todo })}<ChevronRight /></Button>
        : line.leads > 0 && <span className="text-sm text-emerald-700 dark:text-emerald-400">{t('nobodyLeft')}</span>}
    </div>
  ))
  const forms = status.lines.filter((line) => line.kind !== 'source')
  const others = status.lines.filter((line) => line.kind === 'source')

  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(['got', 'on_way', 'todo', 'handled'] as const).map((key) => (
          <div key={key} className="flex flex-col-reverse justify-end rounded-xl border border-border bg-card p-4">
            <dt className="text-sm text-muted-foreground">{t(`numbers.${key}`)}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{status.all[key]}</dd>
          </div>
        ))}
      </dl>
      {status.all.todo > 0 && <Button onClick={() => open()}>{t('seeAll', { count: status.all.todo })}</Button>}
      {status.outside > 0 && (
        <Card><SettingRow title={t('outside', { count: status.outside })} text={t('outsideText')} className="bg-amber-500/10"><Button variant="outline" onClick={onHistory}>{t('outsideOpen')}</Button></SettingRow></Card>
      )}
      {forms.length > 0 && <Card><SectionHead title={t('forms')} />{list(forms)}</Card>}
      {others.length > 0 && <Card><SectionHead title={t('others')} />{list(others)}</Card>}
      <Card>
        <SwitchRow title={t('retry')} text={t('retryText')} on={reminders.retry_form_messages} onChange={(retry_form_messages) => void save({ retry_form_messages })} />
        {(['unmessaged_owner_days', 'unmessaged_admin_days'] as const).map((key) => (
          <SettingRow key={key} title={t(key)} text={t(`${key}_text`)}>
            <Pick aria-label={t(key)} value={reminders[key]} onChange={(e) => void save({ [key]: Number(e.target.value) })}>
              {[...new Set([0, 1, 2, 3, 7, reminders[key]])].sort((a, b) => a - b).map((days) => <option key={days} value={days}>{t('days', { days })}</option>)}
            </Pick>
          </SettingRow>
        ))}
      </Card>
    </>
  )
}
