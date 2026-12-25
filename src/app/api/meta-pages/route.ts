import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { metaToken } from '@/lib/ads/access'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { connectPage } from '@/lib/channels/connect'
import { listPages, savedPages, type MetaPage } from '@/lib/meta-pages/pages'
import { syncLeads } from '@/lib/meta-pages/sync-leads'
import { siteBaseUrl } from '@/lib/site-url'
import { metaRefused, notConnected } from '@/lib/whatsapp/phone-tools'

export const maxDuration = 300

/** The Pages the account's Meta token was given, with what is on for each. */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const token = await metaToken(supabase, accountId)
    if (!token) return notConnected()
    const saved = await savedPages(supabase, accountId)
    let pages
    try {
      pages = await listPages(token)
    } catch (err) {
      return metaRefused('meta-pages', err)
    }
    const known = new Map(saved.map((page) => [page.page_id, page]))
    return NextResponse.json({
      pages: [
        ...pages.map((page) => ({ ...known.get(page.page_id), ...page })),
        // Meta took the Page away from the token: still shown, with its problem.
        ...saved.filter((page) => !pages.some((p) => p.page_id === page.page_id)),
      ],
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Switches form leads, messages, comments and the AI agent on or off for a Page, or sets the first message. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const pageId = String(body.page_id ?? '')
    const token = await metaToken(supabase, accountId)
    if (!token) return notConnected()

    const saved = (await savedPages(supabase, accountId)).find((page) => page.page_id === pageId)
    let name = saved?.name
    if (!name) {
      // The token having the Page is the proof that it is theirs.
      try {
        name = (await listPages(token)).find((page) => page.page_id === pageId)?.name
      } catch (err) {
        return metaRefused('meta-pages', err)
      }
      if (!name) return NextResponse.json({ error: 'bad_request' }, { status: 400 })
    }

    const values: Partial<MetaPage> = {}
    if (typeof body.leads_on === 'boolean') {
      values.leads_on = body.leads_on
      if (body.leads_on && !saved?.leads_on) values.leads_since = new Date().toISOString()
      if (!body.leads_on) values.leads_problem = null
    }
    for (const key of ['messages_on', 'comments_on', 'ai_on'] as const) {
      if (typeof body[key] === 'boolean') values[key] = body[key]
    }
    if ('first_message' in body) values.first_message = body.first_message as MetaPage['first_message']

    const db = supabaseAdmin()
    const { data, error } = await db.from('meta_pages')
      .upsert({ ...(saved ? { id: saved.id } : {}), account_id: accountId, page_id: pageId, name, ...values })
      .select('*').single()
    // Unique: another account works with this Page.
    if (error?.code === '23505') return NextResponse.json({ error: 'taken' }, { status: 409 })
    if (error) throw new Error(error.message)
    await logTeam(accountId, userId, 'Data', 'meta_page')
    const page = data as MetaPage
    if (values.messages_on !== undefined || values.comments_on !== undefined) {
      const connected = page.messages_on || page.comments_on
        ? await connectPage(db, page, token, `${siteBaseUrl(request)}/api/whatsapp/webhook`)
        : { messages_problem: null }
      const { error: saveError } = await db.from('meta_pages').update(connected).eq('id', page.id)
      if (saveError) throw new Error(saveError.message)
    }
    if (values.leads_on) await syncLeads(db, page)
    return NextResponse.json({ page: (await savedPages(supabase, accountId)).find((page) => page.page_id === pageId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
