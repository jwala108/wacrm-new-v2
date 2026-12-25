'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import {
  ArchiveRestore, CircleStop, FileText, Hand, History, Loader2, MessageCircle, MessageCircleWarning, MessageSquareText, Plus, Reply, ShieldCheck, UserCheck,
} from 'lucide-react'
import { toast } from 'sonner'

import { MetaIcon } from '@/components/inbox/row-icons'
import { Button } from '@/components/ui/button'
import { Pick } from '@/components/drip/parts'
import { useCan } from '@/hooks/use-can'
import { memberName, useMembers } from '@/hooks/use-members'
import { STOP_WORDS } from '@/lib/contacts/opt-out'
import type { MetaForm, MetaPage } from '@/lib/meta-pages/pages'
import { DEFAULT_RULES } from '@/lib/meta-pages/rules'
import { createClient } from '@/lib/supabase/client'
import { AnswersView, CommentsView } from './meta-pages/comments-views'
import { AnotherPageSheet, ConnectionSheet } from './meta-pages/connection-sheet'
import { FormPage } from './meta-pages/form-page'
import { HistoryView } from './meta-pages/history-view'
import { FormsView, SafeView } from './meta-pages/leads-views'
import { readMessageStatus, StatusView, type MessageStatus } from './meta-pages/message-status'
import { FirstReplyView, MessagesOff, MessagesView, StopView, WhoView } from './meta-pages/messages-views'
import { OldLeadsSheet } from './meta-pages/old-leads-sheet'
import { ask, Boxes, Dot, OpenBox, SubPage, type DotTone, type Page } from './meta-pages/parts'
import { useForms, useLists, type Lists } from './meta-pages/use-lists'
import { SettingsPanelHead } from './settings-panel-head'

export function MetaPagesPanel() {
  const t = useTranslations('Settings.metaPages')
  const canEdit = useCan('edit-settings')
  const [pages, setPages] = useState<Page[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [looking, setLooking] = useState(false)
  const lists = useLists()
  const router = useRouter()
  const params = useSearchParams()
  const inside = params.has('view')
  const page = pages?.find((p) => p.page_id === params.get('page')) ?? pages?.[0]

  const load = useCallback(async () => {
    const { ok, answer } = await ask('/api/meta-pages')
    if (ok) setPages(answer.pages)
    else setProblem(answer.error === 'not_connected' ? t('notConnected') : t('loadFailed', { reason: answer.message ?? '' }))
    return ok ? (answer.pages as Page[]) : null
  }, [t])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (canEdit) void load()
  }, [canEdit, load])

  async function look() {
    const before = pages?.length ?? 0
    setLooking(true)
    const found = await load()
    setLooking(false)
    if (found && found.length > before) {
      setAdding(false)
      toast.success(t('another.found'))
    } else toast.info(t('another.none'))
  }

  return (
    <section className="animate-in fade-in-50 duration-200">
      {!inside && <SettingsPanelHead title={t('title')} description={t('description')} />}
      {!canEdit ? (
        <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>
      ) : problem ? (
        <p role="alert" className="text-sm text-muted-foreground">{problem}</p>
      ) : !pages ? (
        <Loader2 className="mx-auto my-12 size-6 animate-spin text-muted-foreground" aria-label={t('loading')} />
      ) : (
        <div className="space-y-6">
          {pages.length === 0 && <p className="max-w-[62ch] rounded-xl border border-border p-5 text-sm text-muted-foreground">{t('noPages')}</p>}
          {pages.length > 1 && !inside && (
            <Pick aria-label={t('choosePage')} className="w-full sm:w-auto" value={page!.page_id} onChange={(e) => router.replace(`/settings?tab=meta-pages&page=${e.target.value}`, { scroll: false })}>
              {pages.map((p) => <option key={p.page_id} value={p.page_id}>{p.name}</option>)}
            </Pick>
          )}
          {page && (
            <PageBox
              key={page.page_id}
              page={page}
              lists={lists}
              onChange={(next) => setPages((now) => now!.map((p) => (p.page_id === page.page_id ? { ...p, ...next } : p)))}
            />
          )}
          {!inside && <Button variant="outline" onClick={() => setAdding(true)}><Plus />{t('another.title')}</Button>}
        </div>
      )}
      {adding && <AnotherPageSheet busy={looking} onLook={() => void look()} onClose={() => setAdding(false)} />}
    </section>
  )
}

const VIEWS = ['forms', 'status', 'history', 'safe', 'messages', 'who', 'first', 'stop', 'comments', 'answers'] as const
type View = (typeof VIEWS)[number]

/** One Page: its boxes, or what one of them opened. The address says which, so "back" works. */
function PageBox({ page, lists, onChange }: { page: Page; lists: Lists | null; onChange: (next: Partial<Page>) => void }) {
  const t = useTranslations('Settings.metaPages')
  const router = useRouter()
  const params = useSearchParams()
  const view = VIEWS.find((v) => v === params.get('view'))
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [old, setOld] = useState(false)
  const forms = useForms(page.page_id, page.leads_read_at)
  const form = view === 'forms' ? forms.forms?.find((f) => f.form_id === params.get('form')) : undefined

  function open(next?: View, formId?: string) {
    const query = new URLSearchParams({ tab: 'meta-pages', page: page.page_id, ...(next ? { view: next } : {}), ...(formId ? { form: formId } : {}) })
    router.push(`/settings?${query}`)
  }

  async function save(values: Partial<MetaPage>) {
    setBusy(true)
    const { ok, answer } = await ask('/api/meta-pages', 'PUT', { page_id: page.page_id, ...values })
    setBusy(false)
    if (ok) onChange(answer.page)
    else toast.error(answer.error === 'taken' ? t('taken') : t('saveFailed'), { description: answer.message ?? undefined })
    return ok
  }

  async function switchForm(form: MetaForm, is_on: boolean) {
    forms.replace({ ...form, is_on })
    const { ok, answer } = await ask('/api/meta-pages/forms', 'PUT', { page_id: page.page_id, form_id: form.form_id, is_on })
    forms.replace(ok ? answer.form : form)
    if (!ok) toast.error(t('leads.saveFailed'))
  }

  const given = { page, busy, onSave: save }
  const connection = checking && <ConnectionSheet page={page} onChange={onChange} onClose={() => setChecking(false)} />
  if (form && lists) {
    return (
      <FormPage key={form.id} page={page} form={form} others={forms.forms!.filter((f) => f !== form)} count={forms.counts[form.form_id] ?? 0} lists={lists}
        onSwitch={(on) => void switchForm(form, on)} onSaved={forms.replace} onClose={() => open('forms')} />
    )
  }
  if (view) {
    return (
      <SubPage title={t(`box.${view}`)} text={t(`boxText.${view}`)} back={t('title')} onBack={() => open()}>
        {(view === 'who' || view === 'first' || view === 'stop') && <MessagesOff page={page} onOpen={() => open('messages')} />}
        {view === 'forms' ? <FormsView {...given} lists={lists} list={forms} onSwitch={(f, on) => void switchForm(f, on)} onOpen={(f) => open('forms', f.form_id)} />
          : view === 'status' ? <StatusView onHistory={() => open('history')} />
            : view === 'history' ? <HistoryView page={page} forms={forms.forms ?? []} onChanged={() => void forms.reload()} />
              : view === 'safe' ? <SafeView {...given} onChange={onChange} />
                : view === 'messages' ? <MessagesView {...given} />
                  : view === 'who' ? <WhoView {...given} />
                    : view === 'first' ? <FirstReplyView {...given} hours={lists?.hours ?? null} />
                      : view === 'stop' ? <StopView {...given} />
                        : view === 'comments' ? <CommentsView {...given} onConnection={() => setChecking(true)} />
                          : <AnswersView page={page} lists={lists} onConnection={() => setChecking(true)} onSwitchOn={() => open('comments')} />}
        {connection}
      </SubPage>
    )
  }
  return (
    <>
      <Home page={page} forms={forms.forms} onOpen={open} onOld={() => setOld(true)} onConnection={() => setChecking(true)} />
      {connection}
      {old && forms.forms && <OldLeadsSheet page={page} forms={forms.forms} onDone={() => void forms.reload()} onClose={() => setOld(false)} />}
    </>
  )
}

/** The boxes, each with how it stands now. */
function Home({ page, forms, onOpen, onOld, onConnection }: {
  page: Page; forms: MetaForm[] | null; onOpen: (view: View) => void; onOld: () => void; onConnection: () => void
}) {
  const t = useTranslations('Settings.metaPages')
  const members = useMembers()
  const [status, setStatus] = useState<MessageStatus | null>(null)
  const [today, setToday] = useState<{ today: number; failed: number } | null>(null)
  const [answers, setAnswers] = useState<{ is_on: boolean }[] | null>(null)
  useEffect(() => {
    const db = createClient()
    void readMessageStatus().then(setStatus)
    void db.rpc('form_lead_history', { p_page_id: page.page_id, p_kind: 'all', p_form_id: null, p_search: '', p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone, p_limit: 1, p_offset: 0 })
      .then(({ data }) => setToday(data))
    void db.from('comment_rules').select('is_on').eq('page_id', page.page_id).then(({ data }) => setAnswers(data))
  }, [page.page_id])

  const chats = [page.instagram_on && 'Instagram', page.messages_on && 'Messenger'].filter(Boolean).join(', ')
  const to = page.chats_to ?? DEFAULT_RULES.to
  const giver = to.kind === 'person' ? memberName(members.find((m) => m.user_id === to.people[0])) : t(`leads.to.${to.kind}`)
  const on = forms?.filter((form) => form.is_on).length ?? 0
  const answersOn = answers?.filter((rule) => rule.is_on).length ?? 0
  const problem = page.leads_problem || page.instant_problem || page.messages_problem || page.comments_problem
  const all: DotTone = problem ? 'warn' : page.leads_on || chats || page.comments_on ? 'good' : 'off'
  const waiting = t('home.loading')

  return (
    <div className="space-y-7">
      <section aria-label={page.name} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-5 py-4">
        <MetaIcon className="size-6 shrink-0 text-[#0866ff] dark:text-[#5b9dff]" />
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="truncate text-base font-semibold">{page.name}</h2>
          {page.instagram_username && <p className="text-sm text-muted-foreground">{t('withInstagram', { username: page.instagram_username })}</p>}
        </div>
        {page.id && (
          <Button variant="outline" onClick={onConnection}>
            <Dot tone={all} label={t(`dot.${all}`)} />
            {t('connection.title')}
          </Button>
        )}
      </section>
      <Boxes title={t('tabs.leads')} text={t('home.leads')}>
        <OpenBox icon={FileText} title={t('box.forms')} tone={!page.leads_on ? 'off' : page.leads_problem ? 'warn' : 'good'}
          text={!page.leads_on ? t('home.formsOff') : !forms ? waiting : t('home.forms', { on, all: forms.length })} onOpen={() => onOpen('forms')} />
        <OpenBox icon={History} title={t('box.history')} tone={today?.failed ? 'warn' : undefined}
          text={!today ? waiting : t('home.history', today)} onOpen={() => onOpen('history')} />
        <OpenBox wide icon={MessageCircleWarning} title={t('box.status')} tone={!status ? undefined : status.all.todo ? 'warn' : 'good'}
          text={!status ? waiting : t('home.status', { count: status.all.todo })} onOpen={() => onOpen('status')} />
        <OpenBox icon={ArchiveRestore} title={t('leads.old')} text={page.leads_on ? t('home.old') : t('home.formsOff')} disabled={!page.leads_on || !forms?.length} onOpen={onOld} />
        <OpenBox icon={ShieldCheck} title={t('box.safe')} tone={page.leads_on ? 'good' : 'off'}
          text={!page.leads_on ? t('home.formsOff') : `${t('leads.every', { minutes: page.check_minutes ?? 5 })} · ${t(page.tell_stop ?? true ? 'home.alertOn' : 'home.alertOff')}`} onOpen={() => onOpen('safe')} />
      </Boxes>
      <Boxes title={t('home.chatsTitle')} text={t('home.chats')}>
        <OpenBox icon={MessageCircle} title={t('box.messages')} tone={!chats ? 'off' : page.messages_problem ? 'warn' : 'good'} text={chats || t('dot.off')} onOpen={() => onOpen('messages')} />
        <OpenBox icon={UserCheck} title={t('box.who')} text={[page.ai_on && t('home.aiFirst'), giver].filter(Boolean).join(' · ')} onOpen={() => onOpen('who')} />
        <OpenBox icon={Hand} title={t('box.first')} tone={page.ai_on ? undefined : page.reply_on ? 'good' : 'off'} text={page.ai_on ? t('messages.firstAi') : t(page.reply_on ? 'home.on' : 'dot.off')} onOpen={() => onOpen('first')} />
        <OpenBox icon={CircleStop} title={t('box.stop')} tone={page.stop_on ?? true ? 'good' : 'off'} text={page.stop_on ?? true ? (page.stop_words ?? [...STOP_WORDS]).slice(0, 4).join(', ') : t('dot.off')} onOpen={() => onOpen('stop')} />
      </Boxes>
      <Boxes title={t('tabs.comments')} text={t('home.comments')}>
        <OpenBox icon={MessageSquareText} title={t('box.comments')} tone={!page.comments_on ? 'off' : page.comments_problem ? 'warn' : 'good'}
          text={!page.comments_on ? t('dot.off') : page.comments_problem ? t('comments.problem') : t('home.on')} onOpen={() => onOpen('comments')} />
        <OpenBox icon={Reply} title={t('box.answers')} tone={!answersOn ? 'off' : page.comments_problem || !page.comments_on ? 'warn' : 'good'}
          text={!answers ? waiting : t('home.answers', { on: answersOn, all: answers.length })} onOpen={() => onOpen('answers')} />
      </Boxes>
    </div>
  )
}
