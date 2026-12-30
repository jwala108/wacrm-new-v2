import { after, NextResponse, type NextRequest } from 'next/server'

import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { deliverLoggedEvent, dispatchFirstStage, dispatchLeadStageEvent, logWebLead } from '@/lib/capi/dispatch'
import { withoutAd } from '@/lib/capi/events'
import { addContactTagAndDispatch } from '@/lib/contacts/tag-events'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { clickTime, landingLead } from '@/lib/landing/lead'
import { landingHtml, pickVariant, versionOf } from '@/lib/landing/page'
import { LANDING_HEADER, openPage } from '@/lib/landing/open'
import { firstMessage } from '@/lib/meta-pages/sync-leads'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

type Context = { params: Promise<{ slug: string }> }

/** The public landing page. */
export async function GET(request: NextRequest, context: Context) {
  const page = await openPage(request, context)
  if (!page) {
    return new Response('<!DOCTYPE html><title>Not found</title><p>This page is not available.</p>', {
      status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', [LANDING_HEADER]: '1' },
    })
  }
  const { data: capi } = await supabaseAdmin()
    .from('meta_capi_config').select('dataset_id, is_enabled').eq('account_id', page.account_id).maybeSingle()
  const variant = pickVariant(page, request.cookies.get('_lpv')?.value)
  const response = new NextResponse(
    landingHtml(versionOf(page.content, variant), { pixelId: capi?.is_enabled ? capi.dataset_id : null, variant }),
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  )
  // The same person sees the same version again.
  if (variant) response.cookies.set('_lpv', variant, { path: `/p/${page.slug}`, maxAge: 90 * 86_400, httpOnly: true, sameSite: 'lax' })
  return response
}

/** The filled-in form. Safe to send twice: the page tries again until it gets an answer. */
export async function POST(request: NextRequest, context: Context) {
  const ip = getClientIp(request)
  // Many phones share one address on a mobile network.
  const limit = await checkRateLimit(`landing:${ip}`, { limit: 60, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const page = await openPage(request, context)
  if (!page) return NextResponse.json({ error: 'not_found' }, { status: 404 })
  const lead = landingLead(page, (await request.json().catch(() => null)) ?? {}, {
    fbc: request.cookies.get('_fbc')?.value,
    fbp: request.cookies.get('_fbp')?.value,
    google: request.cookies.get('_gad')?.value,
    ip,
    agent: request.headers.get('user-agent'),
  })
  if (!lead) return NextResponse.json({ error: 'bad_request' }, { status: 400 })

  const db = supabaseAdmin()
  const userId = await resolveAuditUserId(db, page.account_id)
  const { data: added, error } = await db.rpc('add_form_lead', {
    p_account_id: page.account_id, p_user_id: userId, p_lead: lead, p_quiet: false,
  })
  if (error) {
    console.error('[landing] saving a lead failed:', error.message)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
  // Here already: the first answer got lost on the way.
  if (!added) return NextResponse.json({ ok: true, event: null })

  // Meta hears of every lead but Google's. Not only of a person's first one: the
  // answer below would tell a stranger whose number was here before.
  const click = added.click ?? (lead.source === 'google' ? null : withoutAd(lead.id))
  const event = click
    ? await logWebLead(db, {
        id: lead.id, accountId: page.account_id, contactId: added.contact_id,
        fbc: click, clickAt: added.click ? clickTime(click) : lead.at, at: lead.at,
      })
    : null
  after(async () => {
    const { data: contact } = page.lead_stage_id
      ? await db.from('contacts').select('lead_stage_id').eq('id', added.contact_id).maybeSingle()
      : { data: null }
    // Each on its own: one that fails must not stop the other.
    await Promise.allSettled([
      event && deliverLoggedEvent(db, event),
      lead.web.google && dispatchFirstStage(db, page.account_id, added.contact_id),
      // The page's own stage, set with the form, reports its event like a move by hand.
      page.lead_stage_id && contact?.lead_stage_id === page.lead_stage_id && dispatchLeadStageEvent({
        db, accountId: page.account_id, contactId: added.contact_id, stageId: page.lead_stage_id,
      }),
      added.may_write && firstMessage(db, page, added.contact_id, userId),
      ...page.tag_ids.map((tagId) => addContactTagAndDispatch({ db, accountId: page.account_id, contactId: added.contact_id, tagId })),
    ]).then((results) => results.forEach((r) => r.status === 'rejected' && console.error('[landing]', r.reason)))
  })
  return NextResponse.json({ ok: true, event: event?.id ?? null, name: event?.event_name })
}
