import { NextResponse } from 'next/server'

import { badRequest, withPage } from '@/lib/meta-pages/guard'
import { leadPhone, type Answer } from '@/lib/meta-pages/lead'
import { savedForms } from '@/lib/meta-pages/pages'
import { keepLead, openDesk } from '@/lib/meta-pages/sync-leads'

export const maxDuration = 60

/** A lead that could not come in, with its phone number corrected. */
export const POST = (request: Request) => withPage(request, async ({ page, body, account, db }) => {
  const { data: lead } = await db.from('form_leads').select('*')
    .eq('account_id', account.accountId).eq('page_id', page.page_id).eq('id', String(body.id)).not('problem', 'is', null).maybeSingle()
  const form = (await savedForms(account.supabase, page)).find((f) => f.form_id === lead?.form_id)
  if (!lead || !form) return badRequest()
  const desk = await openDesk(db, page)
  const phone = String(body.phone ?? '')
  if (!leadPhone(phone, desk.callingCode)) return NextResponse.json({ error: 'bad_phone' }, { status: 400 })
  const kept = await keepLead(desk, form, {
    ...lead, id: lead.leadgen_id, created_time: lead.lead_at,
    field_data: (lead.answers as Answer[]).map(({ name, value }) => ({ name, values: [value] })),
    custom_disclaimer_responses: lead.consent === null ? undefined : [{ is_checked: lead.consent }],
  }, { via: lead.via, importId: lead.import_id ?? undefined, phone, quiet: lead.via === 'import' })
  return NextResponse.json({ kept })
})
