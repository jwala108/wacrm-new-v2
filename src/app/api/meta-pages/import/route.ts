import { NextResponse } from 'next/server'

import { badRequest, withPage } from '@/lib/meta-pages/guard'
import { countOldLeads, readOldLeads } from '@/lib/meta-pages/old-leads'
import { savedForms } from '@/lib/meta-pages/pages'
import { keepLead, KEPT_DAYS, openDesk } from '@/lib/meta-pages/sync-leads'

export const maxDuration = 300

const DAY = 86_400_000
const OLD_TAG = 'Old lead'

/**
 * Brings in older leads that Meta still has. Nobody is written to. With
 * `preview` it only counts them.
 */
export const POST = (request: Request) => withPage(request, async ({ page, body, account, db }) => {
  const until = Math.min(Date.parse(String(body.until ?? '')) || Date.now(), Date.now())
  const since = Math.max(Date.parse(String(body.since ?? '')), Date.now() - KEPT_DAYS * DAY)
  const chosen = Array.isArray(body.form_ids) ? body.form_ids : null
  const forms = (await savedForms(account.supabase, page)).filter((form) => !chosen || chosen.includes(form.form_id))
  if (!Number.isFinite(since) || since >= until || !forms.length) return badRequest()

  const desk = await openDesk(db, page)
  const read = await readOldLeads(desk, forms, since, until)
  if (body.preview === true) return NextResponse.json({ forms: await countOldLeads(desk, read) })

  let tagId: string | undefined
  if (body.tag === true) {
    const { data } = await db.from('tags').select('id').eq('account_id', page.account_id).eq('name', OLD_TAG).limit(1)
    tagId = data?.[0]?.id ?? (await db.from('tags')
      .insert({ account_id: page.account_id, user_id: account.userId, name: OLD_TAG, color: '#64748b' }).select('id').single()).data?.id
  }
  const { data: made, error } = await db.from('form_imports').insert({
    account_id: page.account_id, page_id: page.page_id, form_ids: forms.map((form) => form.form_id),
    since: new Date(since).toISOString(), until: new Date(until).toISOString(), created_by: account.userId,
  }).select('id').single()
  if (error) throw new Error(error.message)

  let found = 0
  let failed: string | null = null
  try {
    for (const { form, leads } of read) {
      for (const lead of leads) {
        await keepLead(desk, form, lead, { via: 'import', quiet: true, importId: made.id, share: body.share === true, tagId })
        found++
      }
    }
  } catch (err) {
    // What came in so far stays, and can be taken out again.
    failed = err instanceof Error ? err.message : String(err)
    console.error('[form-leads] import:', failed)
  }
  const { data: closed, error: closing } = await db.rpc('close_form_import', { p_import_id: made.id, p_found: found })
  if (closing) throw new Error(closing.message)
  return NextResponse.json({ import: closed, failed })
})
