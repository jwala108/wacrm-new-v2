'use client'

import { useCallback, useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import type { PartState } from '@/lib/channels/connect'
import { ask, SideSheet, Steps, type Page, type StepLine } from './parts'

/** Every part of the connection with a tick or what is missing, asked from Meta now. */
export function ConnectionSheet({ page, onChange, onClose }: { page: Page; onChange: (next: Partial<Page>) => void; onClose: () => void }) {
  const t = useTranslations('Settings.metaPages.connection')
  const format = useFormatter()
  const [parts, setParts] = useState<PartState[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)

  const check = useCallback(async () => {
    setBusy(true)
    const { ok, answer } = await ask('/api/meta-pages/connection', 'POST', { page_id: page.page_id })
    setBusy(false)
    if (!ok) return setFailed(answer.message ?? t('checkFailed'))
    setFailed(null)
    setParts(answer.parts)
    if (answer.page) onChange(answer.page)
    // `onChange` is new on every render of the box.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.page_id, t])

  useEffect(() => {
    void check()
  }, [check])

  async function disconnect() {
    setBusy(true)
    const { ok, answer } = await ask('/api/meta-pages/connection', 'DELETE', { page_id: page.page_id })
    setBusy(false)
    if (!ok) return toast.error(t('disconnectFailed'))
    onChange(answer.page)
    toast.success(t('disconnected'))
    onClose()
  }

  const step = (part: PartState): StepLine => {
    const title = t(`parts.${part.part}`)
    if (part.ok) {
      return {
        state: 'ok', title,
        text: part.part === 'instagram' ? t('instagramOk', { username: page.instagram_username ?? '' })
          : part.part === 'page' || part.part === 'access' || part.part === 'token' ? t(`ok.${part.part}`) : undefined,
      }
    }
    if (part.part === 'instagram' && part.reason === 'none') return { state: 'wait', title, text: t('instagramNone') }
    if (part.part === 'token' && part.reason && !Number.isNaN(Date.parse(part.reason))) {
      return { state: 'no', title, text: t('tokenEnds', { when: format.dateTime(new Date(part.reason), { dateStyle: 'medium' }) }) }
    }
    return { state: 'no', title, text: part.missing.length ? t('missing', { names: part.missing.join(', ') }) : part.reason ?? undefined }
  }
  const missing = [...new Set((parts ?? []).flatMap((part) => part.missing))]
  const hasAccessProblem = parts?.some((part) => part.part === 'access' && !part.ok)
  const inUse = page.leads_on || page.messages_on || page.instagram_on || page.comments_on

  return (
    <SideSheet
      title={t('title')}
      sub={page.instagram_username ? t('of', { page: page.name, username: page.instagram_username }) : page.name}
      onClose={onClose}
      footer={
        <>
          {inUse && <Button variant="ghost" className="mr-auto text-[#b42828] dark:text-status-critical" disabled={busy} onClick={() => setAsking(true)}>{t('disconnect')}</Button>}
          <Button disabled={busy} onClick={() => void check()}>
            {busy && <Loader2 className="animate-spin" />}
            {t('again')}
          </Button>
        </>
      }
    >
      {failed && <p role="alert" className="text-sm text-[#b42828] dark:text-status-critical">{failed}</p>}
      {!parts && !failed && <Loader2 className="mx-auto my-10 size-6 animate-spin text-muted-foreground" aria-label={t('checking')} />}
      {parts && <Steps steps={parts.map(step)} />}
      {missing.length > 0 && (
        <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-4">
          <p className="text-sm font-semibold">{t('fixTitle')}</p>
          <p className="text-sm text-muted-foreground">{t('fixText')}</p>
          <p className="font-mono text-sm break-words">{missing.join(', ')}</p>
        </div>
      )}
      {hasAccessProblem && (
        <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-4">
          <p className="text-sm font-semibold">{t('accessTitle')}</p>
          <p className="text-sm text-muted-foreground">{t('accessText')}</p>
        </div>
      )}
      {parts && <p className="text-sm text-muted-foreground">{t('own')}</p>}

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('askTitle', { page: page.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t('askText')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void disconnect()}>{t('disconnect')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SideSheet>
  )
}

/** How to bring one more Page here. */
export function AnotherPageSheet({ busy, onLook, onClose }: { busy: boolean; onLook: () => void; onClose: () => void }) {
  const t = useTranslations('Settings.metaPages.another')
  return (
    <SideSheet
      title={t('title')}
      onClose={onClose}
      footer={<Button disabled={busy} onClick={onLook}>{busy && <Loader2 className="animate-spin" />}{t('look')}</Button>}
    >
      <ol className="list-decimal space-y-3 pl-5 text-sm">
        <li>{t('step1')}</li>
        <li>{t('step2')}</li>
        <li>{t('step3')}</li>
      </ol>
    </SideSheet>
  )
}
