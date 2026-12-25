'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Chip } from '@/components/drip/parts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import type { MetaForm } from '@/lib/meta-pages/pages'
import type { OldLeads } from '@/lib/meta-pages/old-leads'
import { createClient } from '@/lib/supabase/client'
import { ask, Field, SideSheet, SwitchLine, Two, type Page } from './parts'

const DAY = 86_400_000
const KEPT_DAYS = 90
/** "2026-12-25" of the person's own day. */
const dayOf = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

interface Done { id: string; added: number; known: number; failed: string | null; undone?: number }

export function OldLeadsSheet({ page, forms, onDone, onClose }: { page: Page; forms: MetaForm[]; onDone: () => void; onClose: () => void }) {
  const t = useTranslations('Settings.metaPages.old')
  const [now] = useState(() => Date.now())
  const [days, setDays] = useState<7 | 30 | 90 | 'own'>(30)
  const [from, setFrom] = useState(() => dayOf(now - 30 * DAY))
  const [to, setTo] = useState(() => dayOf(now))
  const [chosen, setChosen] = useState(() => forms.filter((form) => form.is_on).map((form) => form.form_id))
  const [share, setShare] = useState(false)
  const [tag, setTag] = useState(true)
  const [found, setFound] = useState<{ for: string; forms: OldLeads[] | null; problem: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Done | null>(null)

  const range = useMemo(() => {
    if (days !== 'own') return { since: new Date(now - days * DAY).toISOString(), until: new Date(now).toISOString() }
    if (!from || !to || from > to) return null
    return { since: new Date(`${from}T00:00:00`).toISOString(), until: new Date(Math.min(now, Date.parse(`${to}T23:59:59`))).toISOString() }
  }, [days, from, to, now])
  const key = range ? `${range.since} ${range.until}` : ''

  // Counts every form at once: ticking one off needs no new question.
  useEffect(() => {
    if (!range) return
    let gone = false
    const timer = setTimeout(async () => {
      const { ok, answer } = await ask('/api/meta-pages/import', 'POST', { page_id: page.page_id, preview: true, ...range })
      if (!gone) setFound({ for: key, forms: ok ? answer.forms : null, problem: ok ? null : answer.message ?? t('failed') })
    }, 300)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [page.page_id, range, key, t])

  const counted = found?.for === key ? found : null
  const picked = counted?.forms?.filter((form) => chosen.includes(form.form_id)) ?? []
  const sum = (of: 'found' | 'known' | 'bad') => picked.reduce((all, form) => all + form[of], 0)
  const fresh = sum('found') - sum('known') - sum('bad')

  async function bring() {
    setBusy(true)
    const { ok, answer } = await ask('/api/meta-pages/import', 'POST', { page_id: page.page_id, ...range, form_ids: chosen, share, tag })
    setBusy(false)
    if (!ok) return toast.error(t('failed'), { description: answer.message ?? undefined })
    setDone({ ...answer.import, failed: answer.failed })
    onDone()
  }

  async function undo() {
    setBusy(true)
    const { data, error } = await createClient().rpc('undo_form_import', { p_import_id: done!.id })
    setBusy(false)
    if (error) return toast.error(t('undoFailed'))
    setDone({ ...done!, undone: data })
    onDone()
  }

  if (done) {
    return (
      <SideSheet title={t('title')} onClose={onClose} footer={
        <>
          {done.undone === undefined && done.added > 0 && (
            <Button variant="outline" disabled={busy} onClick={() => void undo()}>{busy && <Loader2 className="animate-spin" />}{t('undo')}</Button>
          )}
          <Button onClick={onClose}>{t('done')}</Button>
        </>
      }>
        {done.undone === undefined ? (
          <>
            <div>
              <p className="text-2xl font-semibold tabular-nums">{t('came', { count: done.added })}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t('cameText', { count: done.known })}</p>
            </div>
            {done.failed && <p role="alert" className="text-sm text-[#b42828] dark:text-status-critical">{t('stopped', { reason: done.failed })}</p>}
            {tag && done.added > 0 && <p className="text-sm">{t('tagged')}</p>}
          </>
        ) : (
          <div>
            <p className="text-2xl font-semibold tabular-nums">{t('out', { count: done.undone })}</p>
            {done.undone < done.added && <p className="mt-1 text-sm text-muted-foreground">{t('outText', { count: done.added - done.undone })}</p>}
          </div>
        )}
      </SideSheet>
    )
  }
  return (
    <SideSheet title={t('title')} onClose={onClose} footer={
      <>
        <Button variant="outline" onClick={onClose}>{t('cancel')}</Button>
        <Button disabled={busy || !counted?.forms || !picked.length || sum('found') === 0} onClick={() => void bring()}>
          {busy && <Loader2 className="animate-spin" />}
          {t('bring', { count: fresh })}
        </Button>
      </>
    }>
      <div role="group" aria-label={t('time')} className="flex flex-wrap gap-2">
        {([7, 30, 90] as const).map((n) => <Chip key={n} pressed={days === n} onClick={() => setDays(n)}>{t('days', { count: n })}</Chip>)}
        <Chip pressed={days === 'own'} onClick={() => setDays('own')}>{t('own')}</Chip>
      </div>
      {days === 'own' && (
        <Two>
          <Field label={t('from')}><Input type="date" value={from} min={dayOf(now - KEPT_DAYS * DAY)} max={dayOf(now)} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={t('to')}><Input type="date" value={to} min={dayOf(now - KEPT_DAYS * DAY)} max={dayOf(now)} onChange={(e) => setTo(e.target.value)} /></Field>
        </Two>
      )}
      <div role="group" aria-label={t('forms')} className="space-y-1">
        <FormCheck label={t('allForms')} strong checked={chosen.length === forms.length} onChange={(on) => setChosen(on ? forms.map((form) => form.form_id) : [])} />
        {forms.map((form) => (
          <FormCheck key={form.id} label={form.name} count={counted?.forms?.find((f) => f.form_id === form.form_id)?.found} checked={chosen.includes(form.form_id)}
            onChange={(on) => setChosen((now) => (on ? [...now, form.form_id] : now.filter((id) => id !== form.form_id)))} />
        ))}
      </div>
      <SwitchLine title={t('share')} text={t('shareText')} on={share} onChange={setShare} />
      <SwitchLine title={t('tag')} on={tag} onChange={setTag} />
      <div aria-live="polite">
        {counted?.problem ? (
          <p role="alert" className="text-sm text-[#b42828] dark:text-status-critical">{counted.problem}</p>
        ) : !range ? (
          <p className="text-sm text-muted-foreground">{t('noRange')}</p>
        ) : !counted ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{t('counting')}</p>
        ) : (
          <>
            <p className="text-2xl font-semibold tabular-nums">{t('fresh', { count: fresh })}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {t('freshText', { found: sum('found'), known: sum('known') })} {sum('bad') > 0 && t('bad', { count: sum('bad') })} {t('quiet')}
            </p>
          </>
        )}
      </div>
    </SideSheet>
  )
}

function FormCheck({ label, count, strong, checked, onChange }: { label: string; count?: number; strong?: boolean; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-9 items-center gap-3 text-sm">
      <Checkbox checked={checked} onCheckedChange={(on) => onChange(on === true)} />
      <span className={strong ? 'min-w-0 flex-1 font-medium' : 'min-w-0 flex-1 truncate'}>{label}</span>
      {count !== undefined && <span className="text-muted-foreground tabular-nums">{count}</span>}
    </label>
  )
}
