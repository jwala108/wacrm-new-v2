'use client'

import { useCallback, useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Box } from '@/components/drip/parts'
import { BlankFields, TemplatePick, TemplateWarning } from '@/components/drip/template-message'
import { useFollowUpSetup } from '@/components/drip/use-follow-up-setup'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useCan } from '@/hooks/use-can'
import { emptyBlanks, findTemplate, type DripMessage } from '@/lib/drip/message'
import type { MetaPage } from '@/lib/meta-pages/pages'
import { SettingsPanelHead } from './settings-panel-head'

/** One Page the token has; the rest is there once something was switched on. */
type Page = Pick<MetaPage, 'page_id' | 'name'> & Partial<MetaPage>

async function ask(url: string, method = 'GET', body?: unknown) {
  const response = await fetch(url, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  }).catch(() => null)
  const answer = (await response?.json().catch(() => null)) ?? {}
  return { ok: response?.ok ?? false, answer }
}

export function MetaPagesPanel() {
  const t = useTranslations('Settings.metaPages')
  const canEdit = useCan('edit-settings')
  const [pages, setPages] = useState<Page[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { ok, answer } = await ask('/api/meta-pages')
    if (ok) setPages(answer.pages)
    else setProblem(answer.error === 'not_connected' ? t('notConnected') : t('loadFailed', { reason: answer.message ?? '' }))
  }, [t])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (canEdit) void load()
  }, [canEdit, load])

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      {!canEdit ? (
        <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>
      ) : problem ? (
        <p role="alert" className="text-sm text-muted-foreground">{problem}</p>
      ) : !pages ? (
        <Loader2 className="mx-auto my-12 size-6 animate-spin text-muted-foreground" aria-label={t('loading')} />
      ) : pages.length === 0 ? (
        <p className="max-w-[62ch] rounded-xl border border-border p-5 text-sm text-muted-foreground">{t('noPages')}</p>
      ) : (
        <div className="space-y-6">
          {pages.map((page) => (
            <PageBox
              key={page.page_id}
              page={page}
              onChange={(next) => setPages((now) => now!.map((p) => (p.page_id === page.page_id ? { ...p, ...next } : p)))}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function PageBox({ page, onChange }: { page: Page; onChange: (next: Partial<Page>) => void }) {
  const t = useTranslations('Settings.metaPages')
  const [busy, setBusy] = useState(false)

  async function save(values: Partial<MetaPage>) {
    setBusy(true)
    const { ok, answer } = await ask('/api/meta-pages', 'PUT', { page_id: page.page_id, ...values })
    setBusy(false)
    if (ok) onChange(answer.page)
    else toast.error(answer.error === 'taken' ? t('taken') : t('saveFailed'), { description: answer.message ?? undefined })
  }

  return (
    <Box title={page.name}>
      <SwitchRow
        title={t('leads.title')}
        text={t('leads.text')}
        on={page.leads_on ?? false}
        busy={busy}
        onChange={(on) => void save({ leads_on: on })}
      />
      {page.leads_on && <Leads page={page} busy={busy} onSave={save} onChange={onChange} />}
      <div className="space-y-5 border-t border-border pt-5">
        <SwitchRow
          title={t('inbox.messages')}
          text={page.instagram_username ? t('inbox.messagesBoth', { username: page.instagram_username }) : t('inbox.messagesText')}
          on={page.messages_on ?? false}
          busy={busy}
          onChange={(on) => void save({ messages_on: on })}
        />
        <SwitchRow
          title={t('inbox.comments')}
          text={t('inbox.commentsText')}
          on={page.comments_on ?? false}
          busy={busy}
          onChange={(on) => void save({ comments_on: on })}
        />
        {page.messages_on && (
          <SwitchRow
            title={t('inbox.ai')}
            text={t('inbox.aiText')}
            on={page.ai_on ?? false}
            busy={busy}
            onChange={(on) => void save({ ai_on: on })}
          />
        )}
        {page.messages_problem && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-56"><Problem title={t('inbox.problem')} reason={page.messages_problem} /></div>
            <Button variant="outline" disabled={busy} onClick={() => void save({ messages_on: page.messages_on, comments_on: page.comments_on })}>
              {busy && <Loader2 className="animate-spin" />}
              {t('inbox.again')}
            </Button>
          </div>
        )}
      </div>
    </Box>
  )
}

function SwitchRow({ title, text, on, busy, onChange }: {
  title: string; text: string; on: boolean; busy: boolean; onChange: (on: boolean) => void
}) {
  return (
    <label className="flex items-center justify-between gap-6">
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block max-w-[62ch] text-sm text-muted-foreground">{text}</span>
      </span>
      <Switch checked={on} disabled={busy} onCheckedChange={onChange} aria-label={title} />
    </label>
  )
}

export function Problem({ title, reason }: { title: string; reason: string }) {
  return (
    <p role="alert" className="text-sm text-[#b42828] dark:text-status-critical">
      {title} <span className="text-muted-foreground">{reason}</span>
    </p>
  )
}

function Leads({ page, busy, onSave, onChange }: {
  page: Page; busy: boolean; onSave: (values: Partial<MetaPage>) => Promise<void>; onChange: (next: Partial<Page>) => void
}) {
  const t = useTranslations('Settings.metaPages.leads')
  const format = useFormatter()
  const { setup } = useFollowUpSetup()
  const [bringing, setBringing] = useState(false)
  // Kept here until every blank is filled: only then can it go out.
  const [message, setMessage] = useState<DripMessage | null>(page.first_message ?? null)
  const template = setup ? findTemplate(setup.templates, message) : undefined

  function choose(next: DripMessage | null) {
    setMessage(next)
    const chosen = setup ? findTemplate(setup.templates, next) : undefined
    if (!next || (chosen && !emptyBlanks(chosen, next).length)) void onSave({ first_message: next })
  }

  async function bringOld() {
    setBringing(true)
    const { ok, answer } = await ask('/api/meta-pages/import', 'POST', { page_id: page.page_id })
    setBringing(false)
    if (answer.page) onChange(answer.page)
    if (ok && !answer.page?.leads_problem) toast.success(t('brought', { count: answer.added }))
    else toast.error(t('bringFailed'))
  }

  return (
    <div className="space-y-4 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {page.leads_problem ? (
          <div className="min-w-0 flex-1 basis-56"><Problem title={t('problem')} reason={page.leads_problem} /></div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {page.leads_read_at && t('read', { when: format.dateTime(new Date(page.leads_read_at), { dateStyle: 'medium', timeStyle: 'short' }) })}
          </p>
        )}
        <Button variant="outline" disabled={busy || bringing} onClick={() => void bringOld()}>
          {bringing && <Loader2 className="animate-spin" />}
          {t('bringOld')}
        </Button>
      </div>
      {setup && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-medium">{t('message')}</p>
              <p className="max-w-[62ch] text-sm text-muted-foreground">{t('messageText')}</p>
            </div>
            <div className="flex items-center gap-1">
              <TemplatePick aria-label={t('message')} className="w-52" templates={setup.templates} message={message} disabled={busy} onChange={choose} />
              {message && <Button variant="ghost" disabled={busy} onClick={() => choose(null)}>{t('noMessage')}</Button>}
            </div>
          </div>
          {template && message && (
            <BlankFields template={template} message={message} customFields={[]} disabled={busy} onChange={choose} />
          )}
          <TemplateWarning templates={setup.templates} message={message} />
        </div>
      )}
    </div>
  )
}
