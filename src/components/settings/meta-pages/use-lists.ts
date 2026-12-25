'use client'

import { useCallback, useEffect, useState } from 'react'

import { useFollowUpSetup, type FollowUpSetup } from '@/components/drip/use-follow-up-setup'
import type { MetaForm } from '@/lib/meta-pages/pages'
import { readRules } from '@/lib/meta-pages/rules'
import { createClient } from '@/lib/supabase/client'
import type { CustomField, Tag } from '@/types'

/** What the rules of a form or a comment can point to. */
export interface Lists extends FollowUpSetup {
  tags: Pick<Tag, 'id' | 'name' | 'color'>[]
  automations: { id: string; name: string; is_active: boolean }[]
  addField: (field: CustomField) => void
}

export function useLists(): Lists | null {
  const { setup } = useFollowUpSetup()
  const [more, setMore] = useState<Pick<Lists, 'tags' | 'automations'> | null>(null)
  const [fields, setFields] = useState<CustomField[]>([])
  useEffect(() => {
    const db = createClient()
    void Promise.all([
      db.from('tags').select('id, name, color').order('name'),
      db.from('automations').select('id, name, is_active').order('name'),
    ]).then(([tags, automations]) => setMore({ tags: tags.data ?? [], automations: automations.data ?? [] }))
  }, [])
  if (!setup || !more) return null
  return { ...setup, ...more, customFields: [...setup.customFields, ...fields], addField: (field) => setFields((now) => [...now, field]) }
}

/** The forms of a Page, with how many leads each brought in 90 days. */
export function useForms(pageId: string, readAt: string | null | undefined) {
  const [forms, setForms] = useState<MetaForm[] | null>(null)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const load = useCallback(async () => {
    const db = createClient()
    const [saved, counted] = await Promise.all([
      db.from('meta_forms').select('*').eq('page_id', pageId).order('created_at', { ascending: false }).order('name'),
      db.rpc('form_lead_counts', { p_page_id: pageId }),
    ])
    if (saved.data) setForms(saved.data.map((form) => ({ ...form, rules: readRules(form.rules) })))
    if (counted.data) setCounts(counted.data)
  }, [pageId])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
    // A check may have found a new form.
  }, [load, readAt])
  return { forms, counts, reload: load, replace: (form: MetaForm) => setForms((now) => now!.map((f) => (f.id === form.id ? { ...form, rules: readRules(form.rules) } : f))) }
}

/** "what_is_your_budget?" is how Meta names a question without a label. */
export const questionLabel = (key: string, label?: string) => {
  const words = (label && label !== key ? label : key.replaceAll('_', ' ')).trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
