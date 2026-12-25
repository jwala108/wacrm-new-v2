'use client'

import { useTranslations } from 'next-intl'
import { ArrowUp, Plus, Trash2 } from 'lucide-react'

import { Pick } from '@/components/drip/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { LandingQuestion } from '@/lib/landing/page'
import type { CustomField } from '@/types'

/** "Make a contact field of this name", until the page is saved. */
export const NEW_FIELD = 'new'
const MOST = 8

/** What the form asks besides name and number, and where each answer goes. */
export function Questions({ questions, customFields, onChange }: {
  questions: LandingQuestion[]
  customFields: CustomField[]
  onChange: (questions: LandingQuestion[]) => void
}) {
  const t = useTranslations('Ads.landing.questions')
  const change = (id: string, values: Partial<LandingQuestion>) =>
    onChange(questions.map((q) => (q.id === id ? { ...q, ...values } : q)))
  const up = (i: number) => onChange(questions.with(i - 1, questions[i]).with(i, questions[i - 1]))
  const taken = new Set(questions.map((q) => q.field))

  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="font-medium">{t('title')}</p>
        <p className="text-muted-foreground">{t('text')}</p>
      </div>
      {questions.length > 0 && (
        <ol className="divide-y divide-border rounded-lg border border-border">
          {questions.map((q, i) => (
            <li key={q.id} className="space-y-3 p-3.5">
              <div className="flex items-center gap-2">
                <Input aria-label={t('label')} placeholder={t('label')} value={q.label} required maxLength={120} onChange={(e) => change(q.id, { label: e.target.value })} />
                {i > 0 && <Button type="button" variant="ghost" size="icon" aria-label={t('up')} title={t('up')} onClick={() => up(i)}><ArrowUp /></Button>}
                <Button type="button" variant="ghost" size="icon" aria-label={t('remove')} title={t('remove')} onClick={() => onChange(questions.filter((o) => o.id !== q.id))}><Trash2 /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <Pick aria-label={t('type')} value={q.type} onChange={(e) => change(q.id, { type: e.target.value as LandingQuestion['type'] })}>
                  <option value="text">{t('types.text')}</option>
                  <option value="choice">{t('types.choice')}</option>
                </Pick>
                <label className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0">{t('saveIn')}</span>
                  <Pick value={q.field ?? ''} onChange={(e) => change(q.id, { field: e.target.value || null })}>
                    <option value="">{t('onlyForm')}</option>
                    {(['email', 'company'] as const).map((f) => <option key={f} value={f} disabled={taken.has(f) && q.field !== f}>{t(f)}</option>)}
                    {customFields.map((f) => <option key={f.id} value={f.id} disabled={taken.has(f.id) && q.field !== f.id}>{f.field_name}</option>)}
                    <option value={NEW_FIELD}>{t('newField')}</option>
                  </Pick>
                </label>
                <label className="flex items-center gap-2">
                  <Switch checked={q.required} onCheckedChange={(required) => change(q.id, { required })} />{t('required')}
                </label>
              </div>
              {q.type === 'choice' && (
                <label className="block space-y-1.5">
                  <span>{t('options')}</span>
                  <Textarea value={q.options.join('\n')} required maxLength={1000} onChange={(e) => change(q.id, { options: e.target.value.split('\n') })} />
                </label>
              )}
            </li>
          ))}
        </ol>
      )}
      {questions.length < MOST && (
        <Button type="button" variant="outline" onClick={() => onChange([...questions, { id: crypto.randomUUID(), label: '', type: 'text', options: [], required: false, field: null }])}>
          <Plus />{t('add')}
        </Button>
      )}
    </div>
  )
}
