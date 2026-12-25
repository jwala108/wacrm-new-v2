import { after, NextResponse, type NextRequest } from 'next/server'

import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { deliverLoggedEvent, dispatchFirstStage, logWebLead } from '@/lib/capi/dispatch'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { clickTime, landingLead } from '@/lib/landing/lead'
import { landingHtml, type LandingPage } from '@/lib/landing/page'
import { firstMessage } from '@/lib/meta-pages/sync-leads'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

type Context = { params: Promise<{ slug: string }> }

async function openPage({ params }: Context): Promise<LandingPage | null> {
  const { data, error } = await supabaseAdmin()
    .from('landing_pages')
    .select('*, accounts!inner(disabled_at)')
    .eq('slug', (await params).slug.toLowerCase())
    .eq('is_on', true)
    .is('accounts.disabled_at', null)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data as LandingPage | null
}

/** The public landing page. */
export async function GET(_request: Request, context: Context) {
  const page = await openPage(context)
  if (!page) {
    return new Response('<!DOCTYPE html><title>Not found</title><p>This page is not available.</p>', {
      status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
  }
  const { data: capi } = await supabaseAdmin()
    .from('meta_capi_config').select('dataset_id, is_enabled').eq('account_id', page.account_id).maybeSingle()
  return new Response(landingHtml(page.content, { pixelId: capi?.is_enabled ? capi.dataset_id : null }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

/** The filled-in form. Safe to send twice: the page tries again until it gets an answer. */
export async function POST(request: NextRequest, context: Context) {
  const ip = getClientIp(request)
  // Many phones share one address on a mobile network.
  const limit = checkRateLimit(`landing:${ip}`, { limit: 60, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const page = await openPage(context)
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

  const event = added.click
    ? await logWebLead(db, {
        id: lead.id, accountId: page.account_id, contactId: added.contact_id,
        fbc: added.click, clickAt: clickTime(added.click), at: lead.at,
      })
    : null
  after(async () => {
    // Each on its own: one that fails must not stop the other.
    await Promise.allSettled([
      event && deliverLoggedEvent(db, event),
      lead.web.google && dispatchFirstStage(db, page.account_id, added.contact_id),
      added.may_write && firstMessage(db, page, added.contact_id, userId),
    ]).then((results) => results.forEach((r) => r.status === 'rejected' && console.error('[landing]', r.reason)))
  })
  return NextResponse.json({ ok: true, event: event?.id ?? null, name: event?.event_name })
}
