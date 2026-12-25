import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { badRequest, withPage } from '@/lib/meta-pages/guard'
import { savedForms } from '@/lib/meta-pages/pages'
import { CONTACT_FIELDS, readRules } from '@/lib/meta-pages/rules'

/** Switches a form on or off, or saves what happens to its leads. */
export const PUT = (request: Request) => withPage(request, async ({ page, body, account, db }) => {
  const form = (await savedForms(account.supabase, page)).find((f) => f.form_id === body.form_id)
  if (!form) return badRequest()
  const rules = 'rules' in body ? readRules(body.rules) : null
  const turnedOn = body.is_on === true && !form.is_on
  const { error } = await db.from('meta_forms').update({
    ...(typeof body.is_on === 'boolean' ? { is_on: body.is_on } : {}),
    // What came while it was off comes in quietly.
    ...(turnedOn ? { on_since: new Date().toISOString() } : {}),
    ...(rules ? { rules } : {}),
  }).eq('id', form.id)
  if (error) throw new Error(error.message)

  let filled = 0
  if (rules && body.fill === true) {
    const own = Object.fromEntries(Object.entries(rules.fields).filter(([, to]) => to !== 'show' && !(CONTACT_FIELDS as readonly string[]).includes(to)))
    const { data, error: failed } = await db.rpc('fill_from_answers', {
      p_account_id: page.account_id, p_form_id: form.form_id, p_fields: own, p_overwrite: rules.overwrite,
    })
    if (failed) throw new Error(failed.message)
    filled = data ?? 0
  }
  await logTeam(account.accountId, account.userId, 'Data', 'meta_page')
  return NextResponse.json({ filled, form: (await savedForms(account.supabase, page)).find((f) => f.id === form.id) })
})
