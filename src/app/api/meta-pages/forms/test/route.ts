import { NextResponse } from 'next/server'

import { badRequest, withPage } from '@/lib/meta-pages/guard'
import type { MetaLead } from '@/lib/meta-pages/lead'
import { savedForms } from '@/lib/meta-pages/pages'
import { keepLead, openDesk } from '@/lib/meta-pages/sync-leads'
import { metaCall } from '@/lib/whatsapp/phone-tools'

export const maxDuration = 60

/** How long to wait for Meta to tell us of its test lead. */
const WAIT_MS = 20_000

/**
 * Asks Meta for a test lead and waits for it to come in the usual way. It
 * shows in the history, and never becomes a contact.
 */
export const POST = (request: Request) => withPage(request, async ({ page, body, account, db }) => {
  const form = (await savedForms(account.supabase, page)).find((f) => f.form_id === body.form_id)
  if (!form) return badRequest()
  const desk = await openDesk(db, page)
  // Meta keeps one test lead for each form: the old one has to go first.
  const old = await metaCall(desk.token, `${form.form_id}/test_leads`) as { data?: { id: string }[] }
  for (const lead of old.data ?? []) await metaCall(desk.token, lead.id, 'DELETE')
  const startedAt = Date.now()
  const made = await metaCall(desk.token, `${form.form_id}/test_leads`, 'POST', {})
  const id = String(made.id)

  const came = async () => (await db.from('form_leads').select('id').eq('account_id', page.account_id).eq('leadgen_id', id).maybeSingle()).data
  let arrived = false
  while (!arrived && page.leads_on && form.is_on && !page.instant_problem && Date.now() - startedAt < WAIT_MS) {
    await new Promise((done) => setTimeout(done, 1000))
    arrived = Boolean(await came())
  }
  const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
  if (!arrived) {
    const lead = await metaCall(desk.token, `${id}?fields=id,created_time,field_data`) as unknown as MetaLead
    await keepLead(desk, form, lead, { via: 'check', quiet: true })
  }
  return NextResponse.json({ arrived, seconds, read: arrived || Boolean(await came()) })
})
