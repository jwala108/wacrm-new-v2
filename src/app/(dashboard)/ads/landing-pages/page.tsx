'use client'

import { useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowLeft, ExternalLink, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { AdTabs } from '@/components/ads/ad-tabs'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Box, Pick } from '@/components/drip/parts'
import { BlankFields, TemplatePick, TemplateWarning } from '@/components/drip/template-message'
import { useFollowUpSetup } from '@/components/drip/use-follow-up-setup'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/hooks/use-auth'
import { phoneCountryOptions } from '@/lib/contacts/phone-country'
import { emptyBlanks, findTemplate } from '@/lib/drip/message'
import { landingHtml, type LandingContent, type LandingPage } from '@/lib/landing/page'
import { createClient } from '@/lib/supabase/client'

type Listed = LandingPage & { form_leads: { count: number }[] }
/** Without an id it is not saved yet. */
type Draft = Omit<LandingPage, 'id' | 'account_id'> & { id?: string }

/** Meta fills in the words between {{ }} for each ad. */
const AD_WORDS = '?utm_source=facebook&utm_campaign={{campaign.name}}&ad_id={{ad.id}}'
const address = (slug: string) => `${window.location.origin}/p/${slug}`

export default function LandingPagesPage() {
  const t = useTranslations('Ads.landing')
  const { accountId, account, accountRole, canEditSettings } = useAuth()
  const [pages, setPages] = useState<Listed[] | 'failed' | null>(null)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!accountId) return
    const { data, error } = await createClient()
      .from('landing_pages').select('*, form_leads(count)').eq('account_id', accountId).order('created_at', { ascending: false })
    setPages(error ? 'failed' : (data as unknown as Listed[]))
  }, [accountId])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (canEditSettings) void load()
  }, [canEditSettings, load])

  async function turn(page: Listed, is_on: boolean) {
    setBusy(page.id)
    const { error } = await createClient().from('landing_pages').update({ is_on }).eq('id', page.id)
    if (error) toast.error(t('saveFailed'))
    await load()
    setBusy(null)
  }

  async function copy(link: string) {
    await navigator.clipboard.writeText(link).then(() => toast.success(t('copied')), () => toast.error(link))
  }

  const blank = (): Draft => ({
    slug: '', name: t('defaults.name'), is_on: false, calling_code: '91', first_message: null,
    content: {
      headline: t('defaults.headline'), text: t('defaults.text'), points: t('defaults.points').split('\n'),
      nameLabel: t('defaults.nameLabel'), phoneLabel: t('defaults.phoneLabel'), button: t('defaults.button'),
      consent: t('defaults.consent', { business: account?.name || t('defaults.business') }), thanks: t('defaults.thanks'),
    },
  })

  if (accountRole && !canEditSettings) {
    return <div><AdTabs /><p className="py-16 text-center text-sm text-muted-foreground">{t('adminsOnly')}</p></div>
  }
  if (editing) {
    return <div><AdTabs /><Editor page={editing} onClose={() => { setEditing(null); void load() }} /></div>
  }
  return (
    <div>
      <AdTabs />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[70ch] text-sm text-muted-foreground">{t('intro')}</p>
        <Button size="lg" onClick={() => setEditing(blank())}>{t('new')}</Button>
      </div>
      {pages === null ? (
        <Skeleton className="h-56" />
      ) : pages === 'failed' ? (
        <p role="alert" className="py-16 text-center text-sm text-muted-foreground">{t('loadFailed')}</p>
      ) : pages.length === 0 ? (
        <p className="border-t border-border py-16 text-center text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {pages.map((page) => (
            <li key={page.id} className="flex flex-wrap items-center gap-x-8 gap-y-3 py-5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="font-medium break-words">{page.name}</p>
                <p className="text-sm break-all text-muted-foreground">/p/{page.slug}</p>
              </div>
              <p className="w-24 text-sm text-muted-foreground">
                <span className="text-xl font-semibold text-foreground tabular-nums">{page.form_leads[0]?.count ?? 0}</span>{' '}
                {t('leads', { count: page.form_leads[0]?.count ?? 0 })}
              </p>
              <label className="flex w-28 items-center gap-2 text-sm">
                <Switch checked={page.is_on} disabled={busy === page.id} onCheckedChange={(on) => void turn(page, on)} aria-label={t('on', { name: page.name })} />
                {page.is_on ? t('live') : t('off')}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {page.is_on && (
                  <>
                    <Button variant="outline" onClick={() => void copy(address(page.slug) + AD_WORDS)}>{t('copyAd')}</Button>
                    <Button variant="ghost" onClick={() => void copy(address(page.slug))}>{t('copy')}</Button>
                    <Button variant="ghost" size="icon" aria-label={t('open')} title={t('open')} nativeButton={false} render={<a href={`/p/${page.slug}`} target="_blank" rel="noopener" />}>
                      <ExternalLink />
                    </Button>
                  </>
                )}
                <Button variant="ghost" onClick={() => setEditing(page)}>{t('edit')}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Editor({ page, onClose }: { page: Draft; onClose: () => void }) {
  const t = useTranslations('Ads.landing')
  const locale = useLocale()
  const { accountId } = useAuth()
  const { setup } = useFollowUpSetup()
  const [draft, setDraft] = useState(page)
  const [points, setPoints] = useState(page.content.points.join('\n'))
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)

  const content: LandingContent = { ...draft.content, points: points.split('\n').map((p) => p.trim()).filter(Boolean) }
  const message = draft.first_message
  const template = setup ? findTemplate(setup.templates, message) : undefined
  const unfinished = Boolean(template && message && emptyBlanks(template, message).length)
  const set = (values: Partial<Draft>) => setDraft((now) => ({ ...now, ...values }))
  const write = (key: keyof LandingContent, value: string) =>
    setDraft((now) => ({ ...now, content: { ...now.content, [key]: value } }))

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    const { name, slug, calling_code, first_message } = draft
    const values = { name: name.trim(), slug, calling_code, first_message, content }
    const table = createClient().from('landing_pages')
    const { error } = draft.id
      ? await table.update(values).eq('id', draft.id)
      : await table.insert({ ...values, account_id: accountId })
    setSaving(false)
    if (error) return toast.error(t(error.code === '23505' ? 'taken' : 'saveFailed'))
    toast.success(t('saved'))
    onClose()
  }

  async function remove() {
    const { error } = await createClient().from('landing_pages').delete().eq('id', draft.id!)
    if (error) return toast.error(t('saveFailed'))
    onClose()
  }

  const line = (key: Exclude<keyof LandingContent, 'points'>, max: number, long = false, hint?: string) => {
    const Field = long ? Textarea : Input
    return (
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium">{t(key)}</span>
        <Field value={draft.content[key]} maxLength={max} required={key !== 'text'} onChange={(e) => write(key, e.target.value)} />
        {hint && <span className="block text-muted-foreground">{hint}</span>}
      </label>
    )
  }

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
            </div>
          </Box>
          <Box title={t('pageTitle')}>
            {line('headline', 120)}
            {line('text', 600, true)}
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">{t('points')}</span>
              <Textarea value={points} maxLength={800} onChange={(e) => setPoints(e.target.value)} />
            </label>
            <div className="grid gap-4 sm:grid-cols-3">
              {line('nameLabel', 60)}
              {line('phoneLabel', 60)}
              {line('button', 40)}
            </div>
            {line('consent', 400, true, t('consentHint'))}
            {line('thanks', 300, true)}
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
          <p className="mb-2 text-sm font-medium">{t('preview')}</p>
          <iframe title={t('preview')} sandbox="" srcDoc={landingHtml(content)} className="h-[720px] w-full rounded-xl border border-border bg-white" />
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
