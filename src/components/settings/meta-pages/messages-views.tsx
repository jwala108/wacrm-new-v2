'use client'

import { useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { OPTED_OUT_REPLY, STOP_WORDS } from '@/lib/contacts/opt-out'
import type { OfficeHours } from '@/lib/drip/types'
import { DEFAULT_RULES } from '@/lib/meta-pages/rules'
import { Card, Field, giveToReady, GiveToPick, SettingRow, SwitchRow, type Page, type SavePage } from './parts'

/** Monday the first of a week that is only used for the names of its days. */
const dayName = (format: ReturnType<typeof useFormatter>, day: number) =>
  format.dateTime(new Date(Date.UTC(2024, 0, 7 + day)), { weekday: 'long', timeZone: 'UTC' })

interface View { page: Page; busy: boolean; onSave: SavePage }

export function MessagesView({ page, busy, onSave }: View) {
  const t = useTranslations('Settings.metaPages.messages')
  return (
    <Card>
      {page.messages_problem && (
        <SettingRow title={t('problem')} text={page.messages_problem} className="bg-amber-500/10">
          <Button variant="outline" disabled={busy} onClick={() => void onSave({ messages_on: page.messages_on, instagram_on: page.instagram_on })}>
            {busy && <Loader2 className="animate-spin" />}
            {t('again')}
          </Button>
        </SettingRow>
      )}
      <SwitchRow title={t('instagram')} text={t('instagramText')} on={page.instagram_on ?? false} busy={busy} onChange={(instagram_on) => void onSave({ instagram_on })} />
      <SwitchRow title={t('messenger')} text={t('messengerText')} on={page.messages_on ?? false} busy={busy} onChange={(messages_on) => void onSave({ messages_on })} />
    </Card>
  )
}

/** Shown on the other three pages while no message comes in at all. */
export function MessagesOff({ page, onOpen }: { page: Page; onOpen: () => void }) {
  const t = useTranslations('Settings.metaPages.messages')
  if (page.messages_on || page.instagram_on) return null
  return <Card><SettingRow title={t('offTitle')} text={t('offText')}><Button variant="outline" onClick={onOpen}>{t('offOpen')}</Button></SettingRow></Card>
}

export function WhoView({ page, busy, onSave }: View) {
  const t = useTranslations('Settings.metaPages.messages')
  // Kept here until somebody is chosen: only then can it be saved.
  const [to, setTo] = useState(page.chats_to ?? DEFAULT_RULES.to)
  return (
    <Card>
      <SwitchRow title={t('ai')} text={t('aiText')} on={page.ai_on ?? false} busy={busy} onChange={(ai_on) => void onSave({ ai_on })} />
      <SettingRow title={t('give')} text={t('giveText')}>
        <div className="w-64 max-w-full">
          <GiveToPick label={t('give')} value={to} disabled={busy} onChange={(next) => {
            setTo(next)
            if (giveToReady(next)) void onSave({ chats_to: next })
          }} />
        </div>
      </SettingRow>
    </Card>
  )
}

export function FirstReplyView({ page, busy, hours, onSave }: View & { hours: OfficeHours | null }) {
  const t = useTranslations('Settings.metaPages.messages')
  const format = useFormatter()
  const replyOff = page.ai_on ?? false
  return (
    <Card>
      <SwitchRow
        title={t('first')}
        text={replyOff ? t('firstAi') : t('firstText')}
        on={(page.reply_on ?? false) && !replyOff}
        busy={busy || replyOff}
        onChange={(reply_on) => void onSave({
          reply_on,
          // Switched on with nothing written yet: starts with something that can go out.
          ...(reply_on && !page.reply_day ? { reply_day: t('firstDefault') } : {}),
          ...(reply_on && !page.reply_night ? { reply_night: t('nightDefault') } : {}),
        })}
      />
      {page.reply_on && !replyOff && (
        <div className="space-y-4 px-5 pb-5">
          <Field label={t('inHours')}>
            <Textarea key={page.reply_day} defaultValue={page.reply_day} rows={2} maxLength={1000} disabled={busy}
              onBlur={(e) => e.target.value.trim() !== page.reply_day && void onSave({ reply_day: e.target.value.trim() })} />
          </Field>
          <Field label={t('outHours')} hint={hours && t('hours', {
            days: format.list([...hours.send_days].sort().map((day) => dayName(format, day))), from: hours.from, to: hours.to,
          })}>
            <Textarea key={page.reply_night} defaultValue={page.reply_night} rows={2} maxLength={1000} disabled={busy}
              onBlur={(e) => e.target.value.trim() !== page.reply_night && void onSave({ reply_night: e.target.value.trim() })} />
          </Field>
        </div>
      )}
    </Card>
  )
}

export function StopView({ page, busy, onSave }: View) {
  const t = useTranslations('Settings.metaPages.messages')
  const words = (page.stop_words ?? [...STOP_WORDS]).join(', ')
  return (
    <Card>
      <SwitchRow title={t('stop')} text={t('stopText')} on={page.stop_on ?? true} busy={busy} onChange={(stop_on) => void onSave({ stop_on })} />
      {(page.stop_on ?? true) && (
        <div className="space-y-4 px-5 pb-5">
          <Field label={t('stopWords')} hint={t('stopWordsHint')}>
            <Input key={words} defaultValue={words} disabled={busy}
              onBlur={(e) => {
                const next = e.target.value.split(',').map((w) => w.trim()).filter(Boolean)
                if (next.join(', ') !== words) void onSave({ stop_words: next })
              }} />
          </Field>
          <Field label={t('stopReply')}>
            <Textarea key={page.stop_reply} defaultValue={page.stop_reply || OPTED_OUT_REPLY} rows={2} maxLength={1000} disabled={busy}
              onBlur={(e) => e.target.value.trim() !== (page.stop_reply || OPTED_OUT_REPLY) && void onSave({ stop_reply: e.target.value.trim() })} />
          </Field>
        </div>
      )}
    </Card>
  )
}
