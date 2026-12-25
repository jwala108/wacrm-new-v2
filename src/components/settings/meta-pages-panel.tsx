'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'

import { MetaIcon } from '@/components/inbox/row-icons'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useCan } from '@/hooks/use-can'
import type { MetaPage } from '@/lib/meta-pages/pages'
import { CommentsTab } from './meta-pages/comments-tab'
import { AnotherPageSheet, ConnectionSheet } from './meta-pages/connection-sheet'
import { HistoryTab } from './meta-pages/history-tab'
import { LeadsTab } from './meta-pages/leads-tab'
import { MessagesTab } from './meta-pages/messages-tab'
import { ask, Dot, type DotTone, type Page } from './meta-pages/parts'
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
      <SettingsPanelHead title={t('title')} description={t('description')} />
      {!canEdit ? (
        <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>
      ) : problem ? (
        <p role="alert" className="text-sm text-muted-foreground">{problem}</p>
      ) : !pages ? (
        <Loader2 className="mx-auto my-12 size-6 animate-spin text-muted-foreground" aria-label={t('loading')} />
      ) : (
        <div className="space-y-6">
          {pages.length === 0 && <p className="max-w-[62ch] rounded-xl border border-border p-5 text-sm text-muted-foreground">{t('noPages')}</p>}
          {pages.map((page) => (
            <PageBox
              key={page.page_id}
              page={page}
              lists={lists}
              onChange={(next) => setPages((now) => now!.map((p) => (p.page_id === page.page_id ? { ...p, ...next } : p)))}
            />
          ))}
          <Button variant="outline" onClick={() => setAdding(true)}><Plus />{t('another.title')}</Button>
        </div>
      )}
      {adding && <AnotherPageSheet busy={looking} onLook={() => void look()} onClose={() => setAdding(false)} />}
    </section>
  )
}

const TABS = ['leads', 'messages', 'comments', 'history'] as const

function PageBox({ page, lists, onChange }: { page: Page; lists: Lists | null; onChange: (next: Partial<Page>) => void }) {
  const t = useTranslations('Settings.metaPages')
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const forms = useForms(page.page_id, page.leads_read_at)

  async function save(values: Partial<MetaPage>) {
    setBusy(true)
    const { ok, answer } = await ask('/api/meta-pages', 'PUT', { page_id: page.page_id, ...values })
    setBusy(false)
    if (ok) onChange(answer.page)
    else toast.error(answer.error === 'taken' ? t('taken') : t('saveFailed'), { description: answer.message ?? undefined })
    return ok
  }

  const tone = (on: boolean | undefined, ...problems: (string | null | undefined)[]): DotTone => (!on ? 'off' : problems.some(Boolean) ? 'warn' : 'good')
  const tones = {
    leads: tone(page.leads_on, page.leads_problem, page.instant_problem),
    messages: tone(page.messages_on || page.instagram_on, page.messages_problem),
    comments: tone(page.comments_on, page.comments_problem),
  }
  const all: DotTone = Object.values(tones).includes('warn') ? 'warn' : Object.values(tones).includes('good') ? 'good' : 'off'

  return (
    <section aria-label={page.name} className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <MetaIcon className="size-6 shrink-0 text-[#0866ff] dark:text-[#5b9dff]" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{page.name}</h2>
          {page.instagram_username && <p className="text-sm text-muted-foreground">{t('withInstagram', { username: page.instagram_username })}</p>}
        </div>
        {page.id && (
          <Button variant="outline" onClick={() => setChecking(true)}>
            <Dot tone={all} label={t(`dot.${all}`)} />
            {t('connection.title')}
          </Button>
        )}
      </div>
      <Tabs defaultValue="leads" className="gap-0">
        <div className="overflow-x-auto border-y border-border px-3">
          <TabsList variant="line" className="gap-2 group-data-horizontal/tabs:h-11">
            {TABS.map((tab) => (
              <TabsTrigger key={tab} value={tab} className="px-3 group-data-horizontal/tabs:after:bottom-0">
                {tab !== 'history' && <Dot tone={tones[tab]} label={t(`dot.${tones[tab]}`)} />}
                {t(`tabs.${tab}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="leads">
          <LeadsTab page={page} busy={busy} lists={lists} list={forms} onSave={save} onChange={onChange} />
        </TabsContent>
        <TabsContent value="messages">
          <MessagesTab page={page} busy={busy} hours={lists?.hours ?? null} onSave={save} />
        </TabsContent>
        <TabsContent value="comments">
          <CommentsTab page={page} busy={busy} lists={lists} onSave={save} onConnection={() => setChecking(true)} />
        </TabsContent>
        <TabsContent value="history">
          <HistoryTab page={page} forms={forms.forms ?? []} onChanged={() => void forms.reload()} />
        </TabsContent>
      </Tabs>
      {checking && <ConnectionSheet page={page} onChange={onChange} onClose={() => setChecking(false)} />}
    </section>
  )
}
