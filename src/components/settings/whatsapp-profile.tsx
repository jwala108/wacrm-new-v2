'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { AlignLeft, Globe, Loader2, Mail, MapPin } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import type { BusinessProfile, ProfileText } from '@/lib/whatsapp/phone-tools'

// Meta's own limits; the server checks them again.
const FIELDS: [keyof ProfileText, max: number][] = [['about', 139], ['description', 512], ['address', 256], ['email', 128], ['website', 256]]
const ICONS = { description: AlignLeft, address: MapPin, email: Mail, website: Globe }

interface Loaded { profile: BusinessProfile; name: string | null; phone: string }

/** What customers see when they open the business in WhatsApp. */
export function WhatsAppProfile() {
  const t = useTranslations('Settings.whatsapp.profile')
  const [loaded, setLoaded] = useState<Loaded | { error: string } | null>(null)
  const [text, setText] = useState<ProfileText | null>(null)
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void fetch('/api/whatsapp/profile')
      .then(async (response) => {
        const answer = await response.json()
        setLoaded(response.ok ? answer : { error: answer.error === 'not_connected' ? t('notConnected') : (answer.message ?? t('loadFailed')) })
        if (response.ok) setText(answer.profile)
      })
      .catch(() => setLoaded({ error: t('loadFailed') }))
  }, [t])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])

  if (!loaded) return <Loader2 className="mx-auto my-12 size-6 animate-spin text-muted-foreground" aria-label={t('loading')} />
  if ('error' in loaded || !text) {
    return <p role="alert" className="py-8 text-sm text-muted-foreground">{'error' in loaded ? loaded.error : t('loadFailed')}</p>
  }

  const changed = FIELDS.filter(([key]) => text[key].trim() !== loaded.profile[key])
  const name = loaded.name ?? 'WhatsApp'
  const picture = photo?.url ?? loaded.profile.photo

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const form = new FormData()
    for (const [key] of changed) form.set(key, text![key].trim())
    if (photo) form.set('photo', photo.file)
    setSaving(true)
    const response = await fetch('/api/whatsapp/profile', { method: 'POST', body: form }).catch(() => null)
    const answer = (await response?.json().catch(() => null)) ?? {}
    setSaving(false)
    if (!response?.ok) {
      const known = ['about', 'website', 'photo', 'app_id'].includes(answer.error)
      toast.error(known ? t(`problem.${answer.error}`) : t('saveFailed'), { description: answer.message ?? undefined })
      return
    }
    setLoaded({ ...(loaded as Loaded), profile: answer.profile })
    setText(answer.profile)
    setPhoto(null)
    toast.success(t('saved'))
  }

  const face = (size: string) =>
    picture ? (
      // eslint-disable-next-line @next/next/no-img-element -- Meta's address changes with every read
      <img src={picture} alt="" className={cn('rounded-full object-cover', size)} />
    ) : (
      <span aria-hidden className={cn('grid place-items-center rounded-full bg-emerald-100 font-semibold text-emerald-800', size)}>
        {name.split(/\s+/).map((word) => word[0]).join('').slice(0, 2).toUpperCase()}
      </span>
    )

  return (
    <div className="grid gap-x-16 gap-y-10 xl:grid-cols-[minmax(0,520px)_320px]">
      <form onSubmit={save} className="space-y-5">
        <div className="flex items-center gap-4">
          {face('size-16 text-xl')}
          <label className="inline-flex h-10 cursor-pointer items-center rounded-lg border border-border px-4 text-sm font-medium focus-within:ring-[3px] focus-within:ring-ring/50 hover:bg-muted">
            {t('changePhoto')}
            <input
              type="file"
              accept="image/jpeg,image/png"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                if (file.size > 5 * 1024 * 1024) return void toast.error(t('problem.photo'))
                setPhoto({ file, url: URL.createObjectURL(file) })
              }}
            />
          </label>
        </div>
        {FIELDS.map(([key, max]) => {
          const shared = {
            value: text[key],
            maxLength: max,
            required: key === 'about',
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText({ ...text, [key]: e.target.value }),
          }
          return (
            <label key={key} className="block space-y-1.5">
              <span className="block text-sm font-medium">{t(`fields.${key}`)}</span>
              {key === 'description' ? (
                <Textarea rows={3} {...shared} />
              ) : (
                <Input
                  className="h-10"
                  type={key === 'email' ? 'email' : key === 'website' ? 'url' : 'text'}
                  placeholder={key === 'website' ? 'https://' : undefined}
                  {...shared}
                />
              )}
            </label>
          )
        })}
        <Button type="submit" size="lg" disabled={saving || (!photo && !changed.length)}>{saving ? t('saving') : t('save')}</Button>
      </form>

      <div>
        <p className="mb-3 text-sm text-muted-foreground">{t('preview')}</p>
        <div className="max-w-80 rounded-3xl border border-border bg-card px-5 py-7">
          <div className="flex flex-col items-center gap-1 text-center">
            {face('mb-3 size-24 text-3xl')}
            <p className="text-lg font-semibold">{name}</p>
            <p className="text-sm text-muted-foreground">{loaded.phone}</p>
            <p className="text-sm break-words">{text.about}</p>
          </div>
          <ul className="mt-5 divide-y divide-border border-t border-border text-sm empty:hidden">
            {(['description', 'address', 'email', 'website'] as const).filter((key) => text[key].trim()).map((key) => {
              const Icon = ICONS[key]
              return (
                <li key={key} className="flex gap-3.5 py-3">
                  <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 break-words whitespace-pre-line">{text[key].replace(/^https?:\/\//, '')}</span>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
}
