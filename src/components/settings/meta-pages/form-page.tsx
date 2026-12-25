'use client'

import { useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { ArrowRight, FlaskConical, ListChecks, Loader2, Phone, Plus, Send, Split, Trash2, UserCheck, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'

import { Chip, Pick } from '@/components/drip/parts'
import { BlankFields, MessagePreview, TemplatePick, TemplateWarning } from '@/components/drip/template-message'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { memberName, useMembers } from '@/hooks/use-members'
import { emptyBlanks, findTemplate } from '@/lib/drip/message'
import type { MetaForm } from '@/lib/meta-pages/pages'
import { CALL_MINUTES, CONTACT_FIELDS, sharedFields, type AnswerRule, type FormRules } from '@/lib/meta-pages/rules'
import { createClient } from '@/lib/supabase/client'
import { ask, Boxes, Card, Field, giveToReady, GiveToPick, OpenBox, SettingRow, SideSheet, Steps, SubPage, SwitchLine, SwitchRow, Two, type Page, type StepLine } from './parts'
import { questionLabel, type Lists } from './use-lists'

const KINDS = ['text', 'number', 'date', 'choice', 'phone', 'yes_no'] as const
/** Where an answer goes while nobody chose: the same reading as readLead(). */
const usualField = (key: string) =>
  ['full_name', 'first_name', 'last_name'].includes(key) ? 'name'
    : /^(phone_number|whatsapp_number|work_phone_number)$/.test(key) ? 'phone'
      : /^(work_)?email$/.test(key) ? 'email'
        : key === 'company_name' ? 'company' : 'show'

type Part = 'who' | 'message' | 'next' | 'fields' | 'ifs'

export function FormPage({ page, form, others, count, lists, onSwitch, onSaved, onClose }: {
  page: Page; form: MetaForm; others: MetaForm[]; count: number; lists: Lists
  onSwitch: (on: boolean) => void; onSaved: (form: MetaForm) => void; onClose: () => void
}) {
  const t = useTranslations('Settings.metaPages.form')
  const tLeads = useTranslations('Settings.metaPages.leads')
  const members = useMembers()
  const [rules, setRules] = useState<FormRules>(form.rules)
  const [busy, setBusy] = useState<'save' | 'fill' | 'test' | null>(null)
  const [test, setTest] = useState<{ arrived: boolean; seconds: number } | null>(null)
  const [open, setOpen] = useState<Part | null>(null)
  const [testing, setTesting] = useState(false)
  const set = (next: Partial<FormRules>) => setRules((now) => ({ ...now, ...next }))

  const stage = lists.stages.find((s) => s.id === rules.stage_id) ?? lists.stages[0]
  const tagName = (id: string) => lists.tags.find((tag) => tag.id === id)?.name
  const toName = rules.to.kind === 'person' ? memberName(members.find((m) => m.user_id === rules.to.people[0])) : tLeads(`to.${rules.to.kind}`)
  const template = findTemplate(lists.templates, rules.message)
  const blanks = rules.message && template ? emptyBlanks(template, rules.message) : []
  const questions = form.questions.map((q) => ({ key: q.key, label: questionLabel(q.key, q.label) }))
  const goesTo = (key: string) => rules.fields[key] ?? usualField(key)
  // First and last name make one name together, that is no clash.
  const twice = sharedFields(Object.fromEntries(questions
    .filter((q) => rules.fields[q.key] || !['first_name', 'last_name'].includes(q.key)).map((q) => [q.key, goesTo(q.key)])))
  const fieldName = (to: string) =>
    (CONTACT_FIELDS as readonly string[]).includes(to) || to === 'show' ? t(`fields.${to as 'name'}`) : lists.customFields.find((f) => f.id === to)?.field_name ?? t('fields.show')
  const problem = !giveToReady(rules.to) ? t('needPeople') : blanks.length ? t('needBlanks') : null
  const changed = JSON.stringify(rules) !== JSON.stringify(form.rules)

  async function save(fill = false) {
    setBusy(fill ? 'fill' : 'save')
    const { ok, answer } = await ask('/api/meta-pages/forms', 'PUT', { page_id: page.page_id, form_id: form.form_id, rules, fill })
    setBusy(null)
    if (!ok) return toast.error(tLeads('saveFailed'))
    onSaved(answer.form)
    if (fill) toast.success(t('filled', { count: answer.filled }))
    else {
      toast.success(t('saved'))
      setOpen(null)
    }
  }

  async function sendTest() {
    setBusy('test')
    setTest(null)
    const { ok, answer } = await ask('/api/meta-pages/forms/test', 'POST', { page_id: page.page_id, form_id: form.form_id })
    setBusy(null)
    if (ok) setTest(answer)
    else {
      setTesting(false)
      toast.error(t('testFailed'), { description: answer.message ?? undefined })
    }
  }

  const testSteps: StepLine[] = test ? [
    test.arrived ? { state: 'ok', title: t('test.arrived', { count: test.seconds }) } : { state: 'no', title: t('test.late'), text: form.is_on ? t('test.lateText') : t('test.formOff') },
    { state: 'ok', title: t('test.stage', { stage: stage?.name ?? '' }), text: rules.tag_ids.map(tagName).filter(Boolean).join(', ') || t('test.noTag') },
    rules.to.kind === 'nobody' ? { state: 'wait', title: t('test.nobody') } : { state: 'ok', title: t('test.to', { name: toName }) },
    !rules.message ? { state: 'wait', title: t('test.noMessage') }
      : template && !blanks.length ? { state: 'ok', title: t('test.message', { name: rules.message.template }), text: t('test.messageText') }
        : { state: 'no', title: t('test.messageBad', { name: rules.message.template }) },
    { state: 'ok', title: t('test.out'), text: t('test.outText') },
  ] : []

  const close = () => {
    setRules(form.rules)
    setOpen(null)
  }
  const sheets: Record<Part, { icon: LucideIcon; title: string; sum: string; body: ReactNode }> = {
    who: {
      icon: UserCheck, title: t('who'), sum: [stage?.name, ...rules.tag_ids.map(tagName), toName].filter(Boolean).join(' · '),
      body: <>
      <Two>
        <Field label={t('stage')}>
          <Pick className="w-full" value={stage?.id ?? ''} onChange={(e) => set({ stage_id: e.target.value })}>
            {lists.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Pick>
        </Field>
        <div className="space-y-1.5">
          <span className="block text-sm font-medium">{t('give')}</span>
          <GiveToPick label={t('give')} value={rules.to} onChange={(to) => set({ to })} />
        </div>
      </Two>
      <TagChips label={t('tags')} none={t('noTags')} lists={lists} value={rules.tag_ids} onChange={(tag_ids) => set({ tag_ids })} />
      <Field label={t('known')} hint={t('knownHint')}>
        <Pick className="w-full" value={rules.keep} onChange={(e) => set({ keep: e.target.value as FormRules['keep'] })}>
          {(['keep', 'move', 'quiet'] as const).map((keep) => <option key={keep} value={keep}>{t(`keep.${keep}`)}</option>)}
        </Pick>
      </Field>
      </>,
    },
    message: {
      icon: Send, title: t('message'), sum: rules.message ? `${rules.message.template} · ${t(`at.${rules.message_at}`)}` : t('noMessage'),
      body: <>
      <div className="space-y-1.5">
        <span className="block text-sm font-medium">{t('template')}</span>
        <div className="flex items-center gap-2">
          <TemplatePick aria-label={t('template')} className="flex-1" templates={lists.templates} message={rules.message} onChange={(message) => set({ message })} />
          {rules.message && <Button variant="ghost" onClick={() => set({ message: null })}>{t('noMessage')}</Button>}
        </div>
      </div>
      <TemplateWarning templates={lists.templates} message={rules.message} />
      {rules.message && template && (
        <>
          <MessagePreview template={template} message={rules.message} context={{
            contact: { name: 'Rohit Kumar', phone: '', company: '' },
            customValues: new Map(lists.customFields.map((f) => [f.id, `[${f.field_name}]`])),
            answers: questions.map((q) => ({ name: q.key, value: `[${q.label}]` })),
          }} />
          <BlankFields template={template} message={rules.message} customFields={lists.customFields} questions={questions} onChange={(message) => set({ message })} />
          <Field label={t('when')}>
            <Pick className="w-full" value={rules.message_at} onChange={(e) => set({ message_at: e.target.value as FormRules['message_at'] })}>
              {(['now', 'hours'] as const).map((at) => <option key={at} value={at}>{t(`at.${at}`)}</option>)}
            </Pick>
          </Field>
          <SwitchLine title={t('consent')} text={form.has_consent ? t('consentText') : t('consentNone')} on={rules.need_consent} onChange={(need_consent) => set({ need_consent })} />
          <SwitchLine title={t('undelivered')} on={rules.call_if_failed} onChange={(call_if_failed) => set({ call_if_failed })} />
        </>
      )}
      </>,
    },
    next: {
      icon: Phone, title: t('next'), sum: [t('call', { minutes: rules.call_minutes }), lists.automations.find((a) => a.id === rules.automation_id)?.name].filter(Boolean).join(' · '),
      body: <>
      <Field label={t('callFor')} hint={t('callHint')}>
        <Pick className="w-full" value={rules.call_minutes} onChange={(e) => set({ call_minutes: Number(e.target.value) })}>
          {CALL_MINUTES.map((minutes) => <option key={minutes} value={minutes}>{t('call', { minutes })}</option>)}
        </Pick>
      </Field>
      <Field label={t('automation')} hint={lists.automations.some((a) => a.is_active) ? t('automationHint') : t('noAutomations')}>
        <Pick className="w-full" value={rules.automation_id ?? ''} onChange={(e) => set({ automation_id: e.target.value || null })}>
          <option value="">{t('nothing')}</option>
          {lists.automations.filter((a) => a.is_active || a.id === rules.automation_id).map((a) => (
            <option key={a.id} value={a.id}>{a.is_active ? a.name : t('automationOff', { name: a.name })}</option>
          ))}
        </Pick>
      </Field>
      </>,
    },
    fields: {
      icon: ListChecks, title: t('answers'), sum: [...new Set(questions.map((q) => goesTo(q.key)).filter((to) => to !== 'show').map(fieldName))].join(', ') || t('fields.show'),
      body: <>
      {questions.length === 0 && <p className="text-sm text-muted-foreground">{t('noQuestions')}</p>}
      <Mapping questions={questions} goesTo={goesTo} lists={lists} onChange={(key, to) => set({ fields: { ...rules.fields, [key]: to } })} />
      {twice.length > 0 && <p role="alert" className="text-sm text-[#b42828] dark:text-status-critical">{t('twice', { names: twice.map(fieldName).join(', ') })}</p>}
      <Field label={t('hasAnswer')}>
        <Pick className="w-full" value={rules.overwrite ? 'new' : 'old'} onChange={(e) => set({ overwrite: e.target.value === 'new' })}>
          <option value="old">{t('keepOld')}</option>
          <option value="new">{t('takeNew')}</option>
        </Pick>
      </Field>
      <SwitchLine title={t('aiReads')} on={rules.ai_reads} onChange={(ai_reads) => set({ ai_reads })} />
      <p className="text-sm text-muted-foreground">{t('alsoSaved')}</p>
      {count > 0 && questions.some((q) => !['show', ...CONTACT_FIELDS].includes(goesTo(q.key))) && (
        <Button variant="outline" disabled={busy !== null || Boolean(problem)} onClick={() => void save(true)}>
          {busy === 'fill' && <Loader2 className="animate-spin" />}
          {t('fill', { count })}
        </Button>
      )}
      </>,
    },
    ifs: {
      icon: Split, title: t('ifs'), sum: t('ifsCount', { count: rules.ifs.length }),
      body: <>
      {rules.ifs.map((rule, i) => (
        <IfRule key={i} rule={rule} questions={questions} lists={lists}
          onChange={(next) => set({ ifs: rules.ifs.map((r, at) => (at === i ? next : r)) })}
          onRemove={() => set({ ifs: rules.ifs.filter((_, at) => at !== i) })} />
      ))}
      <Button variant="outline" disabled={!questions.length} onClick={() => set({
        ifs: [...rules.ifs, { question: (questions.find((q) => goesTo(q.key) === 'show') ?? questions[0]).key, value: '', stage_id: null, tag_id: null }],
      })}>
        <Plus />
        {t('addIf')}
      </Button>
      </>,
    },
  }
  const box = (part: Part) => <OpenBox icon={sheets[part].icon} title={sheets[part].title} text={sheets[part].sum} onOpen={() => setOpen(part)} />

  return (
    <SubPage title={form.name} text={t('count', { count })} back={t('back')} onBack={onClose}>
      <Card>
        <SwitchRow title={t('on')} on={form.is_on} onChange={onSwitch} />
        {others.length > 0 && (
          <SettingRow title={t('copy')} text={t('copyText')}>
            <Pick className="w-48" value="" onChange={(e) => {
              const other = others.find((o) => o.id === e.target.value)
              if (!other) return
              // Its answers belong to its own questions: only the same ones make sense here.
              const same = (key: string) => form.questions.some((q) => q.key === key)
              setRules({
                ...other.rules,
                fields: { ...rules.fields, ...Object.fromEntries(Object.entries(other.rules.fields).filter(([key]) => same(key))) },
                ifs: other.rules.ifs.filter((rule) => same(rule.question)),
              })
              toast.success(t('copied', { name: other.name }))
            }}>
              <option value="" disabled>{t('choose')}</option>
              {others.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
            </Pick>
            </SettingRow>
        )}
      </Card>
      {changed && !open && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4 text-sm">
          <span className="min-w-0 flex-1 basis-48">{problem ?? t('notSaved')}</span>
          <Button variant="outline" onClick={() => setRules(form.rules)}>{t('cancel')}</Button>
          <Button disabled={busy !== null || Boolean(problem)} onClick={() => void save()}>{busy === 'save' && <Loader2 className="animate-spin" />}{t('save')}</Button>
        </div>
      )}
      <Boxes title={t('whenItComes')}>
        {box('who')}
        {box('message')}
        {box('next')}
        <OpenBox icon={FlaskConical} title={t('testLead')} text={t('testText')} onOpen={() => { setTesting(true); void sendTest() }} />
      </Boxes>
      <Boxes title={t('whatTheySaid')}>
        {box('fields')}
        {box('ifs')}
      </Boxes>

      {open && (
        <SideSheet title={sheets[open].title} sub={form.name} onClose={close} footer={
          <>
            {problem && <p className="basis-full text-right text-sm text-amber-700 sm:mr-auto sm:basis-auto sm:text-left dark:text-amber-300">{problem}</p>}
            <Button variant="outline" onClick={close}>{t('cancel')}</Button>
            <Button disabled={busy !== null || Boolean(problem) || !changed} onClick={() => void save()}>
              {busy === 'save' && <Loader2 className="animate-spin" />}
              {t('save')}
            </Button>
          </>
        }>
          {sheets[open].body}
        </SideSheet>
      )}
      {testing && (
        <SideSheet title={t('testTitle')} sub={form.name} onClose={() => setTesting(false)} footer={<Button onClick={() => setTesting(false)}>{t('done')}</Button>}>
          {busy === 'test' && <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="size-4 animate-spin" />{t('testing')}</p>}
          {test && <Steps steps={testSteps} />}
        </SideSheet>
      )}
    </SubPage>
  )
}

export function TagChips({ label, none, lists, value, onChange }: { label: string; none: string; lists: Lists; value: string[]; onChange: (ids: string[]) => void }) {
  return (
    <div className="space-y-1.5">
      <span className="block text-sm font-medium">{label}</span>
      {lists.tags.length === 0 ? <p className="text-sm text-muted-foreground">{none}</p> : (
        <div role="group" aria-label={label} className="flex flex-wrap gap-2">
          {lists.tags.map((tag) => (
            <Chip key={tag.id} pressed={value.includes(tag.id)}
              onClick={() => onChange(value.includes(tag.id) ? value.filter((id) => id !== tag.id) : [...value, tag.id])}>
              {tag.name}
            </Chip>
          ))}
        </div>
      )}
    </div>
  )
}

function Mapping({ questions, goesTo, lists, onChange }: {
  questions: { key: string; label: string }[]; goesTo: (key: string) => string; lists: Lists; onChange: (key: string, to: string) => void
}) {
  const t = useTranslations('Settings.metaPages.form')
  const [adding, setAdding] = useState<string | null>(null)
  return (
    <div className="space-y-3">
      {questions.map(({ key, label }) => (
        <div key={key} className="space-y-3">
          <div className="grid grid-cols-[1fr_auto_minmax(0,11rem)] items-center gap-3 text-sm">
            <span className="break-words">{label}</span>
            <ArrowRight aria-hidden className="size-4 text-muted-foreground" />
            <Pick aria-label={t('goesTo', { question: label })} className="w-full" value={goesTo(key)}
              onChange={(e) => (e.target.value === 'add' ? setAdding(key) : onChange(key, e.target.value))}>
              {CONTACT_FIELDS.map((field) => <option key={field} value={field}>{t(`fields.${field}`)}</option>)}
              {lists.customFields.map((field) => <option key={field.id} value={field.id}>{field.field_name}</option>)}
              <option value="show">{t('fields.show')}</option>
              <option value="add">{t('fields.add')}</option>
            </Pick>
          </div>
          {adding === key && <NewField onCancel={() => setAdding(null)} onAdded={(field) => {
            lists.addField(field)
            onChange(key, field.id)
            setAdding(null)
          }} />}
        </div>
      ))}
    </div>
  )
}

function NewField({ onAdded, onCancel }: { onAdded: (field: Lists['customFields'][number]) => void; onCancel: () => void }) {
  const t = useTranslations('Settings.metaPages.form.newField')
  const { accountId, user } = useAuth()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<(typeof KINDS)[number]>('text')
  const [choices, setChoices] = useState('')
  const [busy, setBusy] = useState(false)
  const list = choices.split(',').map((c) => c.trim()).filter(Boolean)

  async function add() {
    setBusy(true)
    const { data, error } = await createClient().from('custom_fields').insert({
      account_id: accountId, user_id: user?.id, field_name: name.trim(), field_type: kind, ...(kind === 'choice' ? { field_options: { choices: list } } : {}),
    }).select('*').single()
    setBusy(false)
    if (error) toast.error(t('failed'))
    else onAdded(data)
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-muted/40 p-4">
      <Two>
        <Field label={t('name')}><Input autoFocus value={name} maxLength={60} placeholder={t('example')} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('kind')}>
          <Pick className="w-full" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
          </Pick>
        </Field>
      </Two>
      {kind === 'choice' && <Field label={t('choices')} hint={t('choicesHint')}><Input value={choices} onChange={(e) => setChoices(e.target.value)} /></Field>}
      <div className="flex gap-2">
        <Button disabled={busy || !name.trim() || (kind === 'choice' && !list.length)} onClick={() => void add()}>{t('add')}</Button>
        <Button variant="ghost" onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </div>
  )
}

function IfRule({ rule, questions, lists, onChange, onRemove }: {
  rule: AnswerRule; questions: { key: string; label: string }[]; lists: Lists; onChange: (rule: AnswerRule) => void; onRemove: () => void
}) {
  const t = useTranslations('Settings.metaPages.form')
  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <Field label={t('ifAnswer')}>
        <Pick className="w-full" value={rule.question} onChange={(e) => onChange({ ...rule, question: e.target.value })}>
          {questions.map((q) => <option key={q.key} value={q.key}>{q.label}</option>)}
        </Pick>
      </Field>
      <Two>
        <Field label={t('ifIs')}><Input value={rule.value} maxLength={200} onChange={(e) => onChange({ ...rule, value: e.target.value })} /></Field>
        <Field label={t('ifStage')}>
          <Pick className="w-full" value={rule.stage_id ?? ''} onChange={(e) => onChange({ ...rule, stage_id: e.target.value || null })}>
            <option value="">{t('ifNoStage')}</option>
            {lists.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Pick>
        </Field>
      </Two>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field label={t('ifTag')}>
            <Pick className="w-full" value={rule.tag_id ?? ''} onChange={(e) => onChange({ ...rule, tag_id: e.target.value || null })}>
              <option value="">{t('noTag')}</option>
              {lists.tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
            </Pick>
          </Field>
        </div>
        <Button variant="ghost" size="icon" aria-label={t('removeIf')} onClick={onRemove}><Trash2 /></Button>
      </div>
    </div>
  )
}
