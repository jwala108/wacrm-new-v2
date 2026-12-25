'use client'

import { useState } from 'react'
import { useFormatter, useNow, useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Pick } from '@/components/drip/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { memberName, useMembers } from '@/hooks/use-members'
import type { MetaForm } from '@/lib/meta-pages/pages'
import { ask, Field, OpenRow, SectionHead, SettingRow, SwitchRow, Two, type Page, type SavePage } from './parts'
import { FormSheet } from './form-sheet'
import { OldLeadsSheet } from './old-leads-sheet'
import type { Lists, useForms } from './use-lists'

export function LeadsTab({ page, busy, lists, list, onSave, onChange }: {
  page: Page; busy: boolean; lists: Lists | null; list: ReturnType<typeof useForms>
  onSave: SavePage; onChange: (next: Partial<Page>) => void
}) {
  const t = useTranslations('Settings.metaPages.leads')
  const format = useFormatter()
  const now = useNow({ updateInterval: 30_000 })
  const [checking, setChecking] = useState(false)
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [old, setOld] = useState(false)
  const { forms, counts } = list
  const shown = forms?.filter((form) => form.name.toLowerCase().includes(search.trim().toLowerCase()))
  const open = forms?.find((form) => form.id === openId)

  async function check() {
    setChecking(true)
    const { ok, answer } = await ask('/api/meta-pages/check', 'POST', { page_id: page.page_id })
    setChecking(false)
    if (answer.page) onChange(answer.page)
    if (!ok || answer.page?.leads_problem) return toast.error(t('checkFailed'))
    toast.success(answer.added ? t('checkFound', { count: answer.added }) : t('checkNone'))
  }

  async function switchForm(form: MetaForm, is_on: boolean) {
    list.replace({ ...form, is_on })
    const { ok, answer } = await ask('/api/meta-pages/forms', 'PUT', { page_id: page.page_id, form_id: form.form_id, is_on })
    list.replace(ok ? answer.form : form)
    if (!ok) toast.error(t('saveFailed'))
  }

  if (!page.leads_on) {
    return <SwitchRow title={t('title')} text={t('text')} on={false} busy={busy} onChange={(leads_on) => void onSave({ leads_on })} />
  }
  return (
    <>
      <SwitchRow title={t('title')} text={t('text')} on busy={busy} onChange={(leads_on) => void onSave({ leads_on })} />
      {page.instant_problem && (
        <SettingRow title={t('notInstant')} text={page.instant_problem} className="bg-amber-500/10" />
      )}
      {page.leads_problem && (
        <SettingRow title={t('problem')} text={page.leads_problem} className="bg-amber-500/10" />
      )}
      <SettingRow
        title={t('backup')}
        text={<>{t('backupText')} {page.leads_read_at && t('read', { when: format.relativeTime(new Date(page.leads_read_at), Math.max(now.getTime(), Date.parse(page.leads_read_at))) })}</>}
      >
        <Button variant="outline" disabled={busy || checking} onClick={() => void check()}>
          {checking && <Loader2 className="animate-spin" />}
          {t('check')}
        </Button>
        <Pick aria-label={t('backup')} disabled={busy} value={page.check_minutes ?? 5} onChange={(e) => void onSave({ check_minutes: Number(e.target.value) })}>
          {[1, 5, 15, 30].map((minutes) => <option key={minutes} value={minutes}>{t('every', { minutes })}</option>)}
        </Pick>
      </SettingRow>
      <SwitchRow title={t('tell')} text={t('tellText')} on={page.tell_stop ?? true} busy={busy} onChange={(tell_stop) => void onSave({ tell_stop })} />
      {page.tell_stop && (
        <div className="px-5 pb-5">
          <Two>
            <Field label={t('who')}>
              <Pick className="w-full" disabled={busy} value={page.tell_who} onChange={(e) => void onSave({ tell_who: e.target.value as Page['tell_who'] })}>
                {(['admins', 'owner', 'team'] as const).map((who) => <option key={who} value={who}>{t(`whoIs.${who}`)}</option>)}
              </Pick>
            </Field>
            <Field label={t('quiet')}>
              <Pick className="w-full" disabled={busy} value={page.quiet_hours} onChange={(e) => void onSave({ quiet_hours: Number(e.target.value) })}>
                {[6, 12, 24, 0].map((hours) => <option key={hours} value={hours}>{t('quietHours', { hours })}</option>)}
              </Pick>
            </Field>
          </Two>
        </div>
      )}
      <SettingRow title={t('old')} text={t('oldText')}>
        <Button variant="outline" disabled={busy || !forms?.length} onClick={() => setOld(true)}>{t('bringOld')}</Button>
      </SettingRow>

      <SectionHead title={t('forms')}>
        {(forms?.length ?? 0) > 5 && (
          <Input className="w-44" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} aria-label={t('search')} />
        )}
      </SectionHead>
      {!shown || !lists ? (
        <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" aria-label={t('loading')} />
      ) : shown.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted-foreground">{forms!.length ? t('noMatch') : t('noForms')}</p>
      ) : (
        shown.map((form) => (
          <OpenRow
            key={form.id}
            title={form.name}
            text={<FormSummary form={form} lists={lists} />}
            off={!form.is_on}
            aside={t('count', { count: counts[form.form_id] ?? 0 })}
            onOpen={() => setOpenId(form.id)}
          >
            <Switch checked={form.is_on} onCheckedChange={(on) => void switchForm(form, on)} aria-label={form.name} />
          </OpenRow>
        ))
      )}
      <SettingRow title={t('newForm')} text={t('newFormText')}>
        <Pick aria-label={t('newForm')} disabled={busy} value={page.new_forms_on ? 'on' : 'off'} onChange={(e) => void onSave({ new_forms_on: e.target.value === 'on' })}>
          <option value="on">{t('newOn')}</option>
          <option value="off">{t('newOff')}</option>
        </Pick>
      </SettingRow>

      {open && lists && (
        <FormSheet key={open.id} page={page} form={open} others={forms!.filter((form) => form !== open)} count={counts[open.form_id] ?? 0} lists={lists}
          onSwitch={(on) => void switchForm(open, on)} onSaved={list.replace} onClose={() => setOpenId(null)} />
      )}
      {old && forms && (
        <OldLeadsSheet page={page} forms={forms} onDone={() => void list.reload()} onClose={() => setOld(false)} />
      )}
    </>
  )
}

/** "New, Demat, Ravi, demat_steps, call within 10 minutes" */
function FormSummary({ form, lists }: { form: MetaForm; lists: Lists }) {
  const t = useTranslations('Settings.metaPages.leads')
  const tForm = useTranslations('Settings.metaPages.form')
  const members = useMembers()
  if (!form.is_on) return t('off')
  const { rules } = form
  return [
    (lists.stages.find((s) => s.id === rules.stage_id) ?? lists.stages[0])?.name,
    ...rules.tag_ids.map((id) => lists.tags.find((tag) => tag.id === id)?.name),
    rules.to.kind === 'person' ? memberName(members.find((m) => m.user_id === rules.to.people[0])) : t(`to.${rules.to.kind}`),
    rules.message?.template ?? t('noMessage'),
    rules.call_minutes ? tForm('callSum', { minutes: rules.call_minutes }) : null,
  ].filter(Boolean).join(' · ')
}
