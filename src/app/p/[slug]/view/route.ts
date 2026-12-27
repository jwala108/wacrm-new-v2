import { NextResponse, type NextRequest } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { cameFrom } from '@/lib/landing/lead'
import { openPage } from '@/lib/landing/open'
import { isVariant } from '@/lib/landing/page'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

/** A browser opened the page. Sent by the page's script, so link previews and most robots do not count. */
export async function POST(request: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const limit = await checkRateLimit(`landing-view:${getClientIp(request)}`, { limit: 120, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const done = new NextResponse(null, { status: 204 })
  // Somebody signed in to the CRM is looking at their own work.
  if (request.cookies.getAll().some((c) => c.name.startsWith('sb-'))) return done

  const page = await openPage(request, context)
  if (!page) return NextResponse.json({ error: 'not_found' }, { status: 404 })
  const body = (await request.json().catch(() => null)) ?? {}
  // One mark per test: whoever knew the page before counts in the new test too.
  const mark = page.test_id ?? '1'
  const { error } = await supabaseAdmin().rpc('count_landing_view', {
    p_page_id: page.id,
    p_variant: isVariant(page, body.variant) ? body.variant : '',
    p_source: cameFrom(body.url, { fbc: request.cookies.get('_fbc')?.value, google: request.cookies.get('_gad')?.value }).source,
    p_new: request.cookies.get('_lps')?.value !== mark,
  })
  if (error) console.error('[landing] counting a view failed:', error.message)
  else done.cookies.set('_lps', mark, { path: `/p/${page.slug}`, maxAge: 365 * 86_400, httpOnly: true, sameSite: 'lax' })
  return done
}
