import type { SupabaseClient } from '@supabase/supabase-js'

import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { all, savedForms, type MetaForm, type MetaPage } from './pages'
import { DEFAULT_RULES } from './rules'

interface FormInMeta {
  id: string
  name?: string
  status?: string
  questions?: { key?: string; label?: string }[]
  legal_content?: { custom_disclaimer?: { checkboxes?: unknown[] } }
}

/** Reads the forms of a Page from Meta. A new one starts as the Page says, and the team is told. */
export async function refreshForms(db: SupabaseClient, page: MetaPage, token: string): Promise<MetaForm[]> {
  const read = (fields: string) => all<FormInMeta>(token, `${page.page_id}/leadgen_forms?fields=${fields}&limit=100`)
  const [inMeta, before] = await Promise.all([
    read('id,name,status,questions,legal_content{custom_disclaimer}').catch((err) => {
      // The leads matter more than what else Meta says about a form.
      if (!(err instanceof MetaApiError) || err.code === 190) throw err
      return read('id,name,status')
    }),
    savedForms(db, page),
  ])
  const known = new Map(before.map((form) => [form.form_id, form]))
  const rows = inMeta.map((form) => ({
    account_id: page.account_id,
    page_id: page.page_id,
    form_id: form.id,
    name: form.name ?? form.id,
    status: form.status ?? null,
    questions: form.questions?.flatMap((q) => (q.key ? [{ key: q.key, label: q.label ?? q.key }] : [])) ?? known.get(form.id)?.questions ?? [],
    has_consent: Boolean(form.legal_content?.custom_disclaimer?.checkboxes?.length),
  }))
  // The first look at a Page: its forms are not news.
  const first = !page.leads_read_at
  const fresh = rows.filter((row) => !known.has(row.form_id))
  if (fresh.length) {
    const isOn = first || page.new_forms_on
    const { data, error } = await db.from('meta_forms').upsert(
      fresh.map((row) => ({
        ...row,
        is_on: isOn,
        rules: { ...DEFAULT_RULES, message: page.first_message },
      })),
      { onConflict: 'account_id,form_id', ignoreDuplicates: true },
    ).select('name')
    if (error) throw new Error(error.message)
    if (!first && data.length) {
      await db.rpc('tell_team', {
        p_account_id: page.account_id, p_who: 'admins', p_type: 'form_new',
        p_title: isOn ? 'New form in Meta' : 'New form in Meta, still off',
        p_body: data.map((form) => form.name).join(', '),
      })
    }
  }
  for (const row of rows) {
    const old = known.get(row.form_id)
    if (!old || (['name', 'status', 'has_consent'] as const).every((key) => old[key] === row[key]) && JSON.stringify(old.questions) === JSON.stringify(row.questions)) continue
    const { error } = await db.from('meta_forms').update(row).eq('id', old.id)
    if (error) throw new Error(error.message)
  }
  return savedForms(db, page)
}
