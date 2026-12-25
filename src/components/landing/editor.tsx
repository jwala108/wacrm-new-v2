'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowLeft, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Box, Chip, Pick } from '@/components/drip/parts'
import { BlankFields, TemplatePick, TemplateWarning } from '@/components/drip/template-message'
import { useFollowUpSetup } from '@/components/drip/use-follow-up-setup'
import { PicturePick } from '@/components/landing/picture-pick'
import { NEW_FIELD, Questions } from '@/components/landing/questions'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Segments } from '@/components/ui/segments'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/hooks/use-auth'
import { canTakeLeads, memberName, useMembers } from '@/hooks/use-members'
import { phoneCountryOptions } from '@/lib/contacts/phone-country'
import { emptyBlanks, findTemplate } from '@/lib/drip/message'
import { landingHtml, versionOf, type LandingContent, type LandingPage, type LandingVersion } from '@/lib/landing/page'
import { toLocalInput } from '@/lib/local-datetime'
import { createClient } from '@/lib/supabase/client'
import type { Tag } from '@/types'

/** Without an id it is not saved yet. */
export type Draft = Omit<LandingPage, 'id' | 'account_id'> & { id?: string }

type Words = 'headline' | 'text' | 'nameLabel' | 'phoneLabel' | 'button' | 'consent' | 'thanks'

export function Editor({ page, onClose }: { page: Draft; onClose: () => void }) {
  const t = useTranslations('Ads.landing')
  const locale = useLocale()
  const { accountId, user } = useAuth()
  const { setup } = useFollowUpSetup()
  const members = useMembers()
  const [tags, setTags] = useState<Tag[]>([])
  const [draft, setDraft] = useState(page)
  const [version, setVersion] = useState<'a' | 'b'>('a')
  const [sent, setSent] = useState(false)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  useEffect(() => {
    void createClient().from('tags').select('*').order('name').then(({ data }) => setTags((data ?? []) as Tag[]))
  }, [])

  const { content } = draft
  const message = draft.first_message
  const template = setup ? findTemplate(setup.templates, message) : undefined
  const unfinished = Boolean(template && message && emptyBlanks(template, message).length)
  const set = (values: Partial<Draft>) => setDraft((now) => ({ ...now, ...values }))
  const write = (values: Partial<LandingContent>) => setDraft((now) => ({ ...now, content: { ...now.content, ...values } }))

  // What the two versions differ in is written into the one that is open.
  const onB = version === 'b' && Boolean(content.b)
  const shown = versionOf(content, onB ? ':b' : '')
  const writeVersion = (values: Partial<LandingVersion>) => (onB ? write({ b: { ...content.b!, ...values } }) : write(values))
  function compare(on: boolean) {
    const { headline, text, points, button, photo } = content
    setDraft((now) => ({
      ...now,
      test_id: on ? crypto.randomUUID() : null,
      content: { ...now.content, b: on ? { headline, text, points, button, photo } : undefined },
    }))
    setVersion(on ? 'b' : 'a')
  }

  async function pickAfter(to: string) {
    if (to === 'link') return write({ after: { to, url: '' } })
    if (to !== 'whatsapp') return write({ after: undefined })
    const after = { to, number: '', text: t('defaults.chatText'), button: t('defaults.chatButton') } as const
    write({ after })
    // The number that is connected to the CRM, if Meta says it.
    const answer = await fetch('/api/whatsapp/profile').then((r) => (r.ok ? r.json() : null)).catch(() => null)
    const number = answer?.phone
    if (number) {
      setDraft((now) => now.content.after?.to === 'whatsapp' && !now.content.after.number
        ? { ...now, content: { ...now.content, after: { ...now.content.after, number } } } : now)
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (draft.starts_at && draft.ends_at && draft.ends_at <= draft.starts_at) return void toast.error(t('datesWrong'))
    setSaving(true)
    const db = createClient()
    const tidy = (points: string[]) => points.map((p) => p.trim()).filter(Boolean)
    const questions = (content.questions ?? []).map((q) => ({ ...q, options: q.type === 'choice' ? tidy(q.options) : [] }))
    for (const q of questions.filter((one) => one.field === NEW_FIELD)) {
      const { data, error } = await db.from('custom_fields')
        .insert({ field_name: q.label.trim(), field_type: 'text', user_id: user?.id, account_id: accountId }).select('id').single()
      if (error) {
        setSaving(false)
        return void toast.error(t('questions.fieldFailed', { name: q.label }))
      }
      q.field = data.id as string
      // Made once, even when saving the page fails below.
      write({ questions: content.questions!.map((one) => (one.id === q.id ? { ...one, field: q.field } : one)) })
    }
    const { id, ...rest } = draft
    const values = {
      ...rest,
      name: draft.name.trim(),
      content: { ...content, points: tidy(content.points), questions, ...(content.b && { b: { ...content.b, points: tidy(content.b.points) } }) },
    }
    // Rows from the list carry both; neither may change.
    delete (values as Partial<LandingPage>).account_id
    const { error } = id
      ? await db.from('landing_pages').update(values).eq('id', id)
      : await db.from('landing_pages').insert({ ...values, account_id: accountId })
    setSaving(false)
    if (error) return void toast.error(t(error.code === '23505' ? 'taken' : 'saveFailed'))
    toast.success(t('saved'))
    onClose()
  }

  async function remove() {
    const { error } = await createClient().from('landing_pages').delete().eq('id', draft.id!)
    if (error) return toast.error(t('saveFailed'))
    onClose()
  }

  const words = (key: Words, max: number, long = false, hint?: string) => {
    const Field = long ? Textarea : Input
    const own = key === 'headline' || key === 'text' || key === 'button'
    return (
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium">{t(key)}</span>
        <Field
          value={own ? shown[key] : content[key]} maxLength={max} required={key !== 'text'}
          onChange={(e) => (own ? writeVersion({ [key]: e.target.value }) : write({ [key]: e.target.value }))}
        />
        {hint && <span className="block text-muted-foreground">{hint}</span>}
      </label>
    )
  }
  const time = (key: 'starts_at' | 'ends_at') => (
    <label className="block space-y-1.5 text-sm">
      <span className="font-medium">{t(key)}</span>
      <Input
        type="datetime-local" value={draft[key] ? toLocalInput(new Date(draft[key])) : ''}
        onChange={(e) => set({ [key]: e.target.value ? new Date(e.target.value).toISOString() : null })}
      />
    </label>
  )
  const { after } = content

  return (
    <form onSubmit={save} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="ghost" onClick={onClose}><ArrowLeft />{t('back')}</Button>
        <Button type="submit" size="lg" disabled={saving || unfinished}>{saving && <Loader2 className="animate-spin" />}{t('save')}</Button>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_390px]">
        <div className="min-w-0 space-y-6">
          <Box title={draft.name || t('defaults.name')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">{t('name')}</span>
                <Input value={draft.name} maxLength={80} required onChange={(e) => set({ name: e.target.value })} />
              </label>
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">{t('country')}</span>
                <Pick className="w-full" value={draft.calling_code} onChange={(e) => set({ calling_code: e.target.value })}>
                  {phoneCountryOptions(locale).map((c) => <option key={c.callingCode} value={c.callingCode}>{c.label}</option>)}
                </Pick>
              </label>
              <label className="block space-y-1.5 text-sm sm:col-span-2">
                <span className="font-medium">{t('slug')}</span>
                <span className="flex items-center gap-2">
                  <span className="text-muted-foreground">/p/</span>
                  <Input
                    value={draft.slug} required minLength={2} maxLength={60} pattern="[a-z0-9][a-z0-9\-]+" title={t('slugHint')}
                    onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[\s_]+/g, '-') })}
                  />
                </span>
                <span className="block text-muted-foreground">{t('slugHint')}</span>
              </label>
              {time('starts_at')}
              {time('ends_at')}
              <p className="text-sm text-muted-foreground sm:col-span-2">{t('timeHint')}</p>
            </div>
          </Box>

          <Box
            title={t('pageTitle')}
            text={content.b ? t('testHint') : undefined}
            aside={
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={Boolean(content.b)} onCheckedChange={compare} />
                {t('test')}
              </label>
            }
          >
            {content.b && (
              <Segments
                label={t('test')} value={version} onPick={setVersion}
                options={(['a', 'b'] as const).map((value) => ({ value, label: t('version', { version: value.toUpperCase() }) }))}
              />
            )}
            {words('headline', 120)}
            {words('text', 600, true)}
            <PicturePick key={version} kind="photo" path={shown.photo} onChange={(photo) => writeVersion({ photo })} />
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">{t('points')}</span>
              <Textarea value={shown.points.join('\n')} maxLength={800} onChange={(e) => writeVersion({ points: e.target.value.split('\n') })} />
            </label>
            {words('button', 40)}
          </Box>

          <Box title={t('formTitle')}>
            <PicturePick kind="logo" path={content.logo} onChange={(logo) => write({ logo })} />
            <div className="grid gap-4 sm:grid-cols-2">
              {words('nameLabel', 60)}
              {words('phoneLabel', 60)}
            </div>
            <Questions questions={content.questions ?? []} customFields={setup?.customFields ?? []} onChange={(questions) => write({ questions })} />
            {words('consent', 400, true, t('consentHint'))}
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">{t('privacy')}</span>
              <Input type="url" pattern="https?://.+" maxLength={500} placeholder="https://" value={content.privacy ?? ''} onChange={(e) => write({ privacy: e.target.value })} />
              <span className="block text-muted-foreground">{t('privacyHint')}</span>
            </label>
          </Box>

          <Box title={t('afterTitle')}>
            {words('thanks', 300, true)}
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">{t('after')}</span>
              <Pick className="w-full" value={after?.to ?? ''} onChange={(e) => void pickAfter(e.target.value)}>
                <option value="">{t('afterNothing')}</option>
                <option value="whatsapp">{t('afterWhatsapp')}</option>
                <option value="link">{t('afterLink')}</option>
              </Pick>
            </label>
            {after?.to === 'whatsapp' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium">{t('chatNumber')}</span>
                  <Input type="tel" required pattern="\+?[0-9 \-]{8,20}" title={t('chatNumberHint')} value={after.number} onChange={(e) => write({ after: { ...after, number: e.target.value } })} />
                  <span className="block text-muted-foreground">{t('chatNumberHint')}</span>
                </label>
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium">{t('button')}</span>
                  <Input required maxLength={40} value={after.button} onChange={(e) => write({ after: { ...after, button: e.target.value } })} />
                </label>
                <label className="block space-y-1.5 text-sm sm:col-span-2">
                  <span className="font-medium">{t('chatText')}</span>
                  <Input maxLength={300} value={after.text} onChange={(e) => write({ after: { ...after, text: e.target.value } })} />
                </label>
              </div>
            )}
            {after?.to === 'link' && (
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">{t('afterUrl')}</span>
                <Input type="url" required pattern="https?://.+" maxLength={500} placeholder="https://" value={after.url} onChange={(e) => write({ after: { ...after, url: e.target.value } })} />
              </label>
            )}
          </Box>

          <Box title={t('leadTitle')} text={t('leadText')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">{t('stage')}</span>
                <Pick className="w-full" value={draft.lead_stage_id ?? ''} onChange={(e) => set({ lead_stage_id: e.target.value || null })}>
                  <option value="">{t('stageUsual')}</option>
                  {setup?.stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
                </Pick>
              </label>
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">{t('owner')}</span>
                <Pick className="w-full" value={draft.owner_id ?? ''} onChange={(e) => set({ owner_id: e.target.value || null })}>
                  <option value="">{t('ownerUsual')}</option>
                  {members.filter((m) => canTakeLeads(m) || m.user_id === draft.owner_id).map((m) => (
                    <option key={m.user_id} value={m.user_id}>{memberName(m)}</option>
                  ))}
                </Pick>
              </label>
            </div>
            <div className="space-y-1.5 text-sm">
              <p id="landing-tags" className="font-medium">{t('tags')}</p>
              {tags.length ? (
                <div role="group" aria-labelledby="landing-tags" className="flex flex-wrap gap-2">
                  {tags.map((tag) => {
                    const on = draft.tag_ids.includes(tag.id)
                    return (
                      <Chip key={tag.id} pressed={on} onClick={() => set({ tag_ids: on ? draft.tag_ids.filter((id) => id !== tag.id) : [...draft.tag_ids, tag.id] })}>
                        <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: tag.color }} />{tag.name}
                      </Chip>
                    )
                  })}
                </div>
              ) : <p className="text-muted-foreground">{t('noTags')}</p>}
            </div>
          </Box>

          {setup && (
            <Box
              title={t('message')}
              text={t('messageText')}
              aside={
                <div className="flex items-center gap-1">
                  <TemplatePick aria-label={t('message')} className="w-52" templates={setup.templates} message={message} onChange={(m) => set({ first_message: m })} />
                  {message && <Button type="button" variant="ghost" onClick={() => set({ first_message: null })}>{t('noMessage')}</Button>}
                </div>
              }
            >
              {template && message && (
                <BlankFields template={template} message={message} customFields={[]} onChange={(m) => set({ first_message: m })} />
              )}
              <TemplateWarning templates={setup.templates} message={message} />
            </Box>
          )}
          {draft.id && <Button type="button" variant="ghost" className="text-destructive" onClick={() => setRemoving(true)}>{t('delete')}</Button>}
        </div>
        <div className="lg:sticky lg:top-4">
          <Segments
            label={t('preview')} className="mb-2" value={sent ? 'sent' : 'form'} onPick={(value) => setSent(value === 'sent')}
            options={[{ value: 'form', label: t('preview') }, { value: 'sent', label: t('previewSent') }]}
          />
          <iframe title={t('preview')} sandbox="" srcDoc={landingHtml(shown, undefined, sent)} className="h-[720px] w-full rounded-xl border border-border bg-white" />
        </div>
      </div>
      <Dialog open={removing} onOpenChange={setRemoving}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle', { name: draft.name })}</DialogTitle>
            <DialogDescription>{t('deleteText')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRemoving(false)}>{t('cancel')}</Button>
            <Button type="button" variant="destructive" onClick={() => void remove()}>{t('delete')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  )
}
