import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { metaToken } from '@/lib/ads/access'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { connectPage } from '@/lib/channels/connect'
import { listPages, savedPages, type MetaPage } from '@/lib/meta-pages/pages'
import { readGiveTo } from '@/lib/meta-pages/rules'
import { syncLeads } from '@/lib/meta-pages/sync-leads'
import { siteBaseUrl } from '@/lib/site-url'
import { metaRefused, notConnected } from '@/lib/whatsapp/phone-tools'

export const maxDuration = 300

/** The Pages the account's Meta token was given, with what is on for each. */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const token = await metaToken(supabaseAdmin(), accountId)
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

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : undefined)
const oneOf = <T,>(value: unknown, of: readonly T[]) => of.find((v) => v === value)

/** Everything of a Page that is only a setting. Left out: what was not sent, or makes no sense. */
function readSettings(body: Record<string, unknown>): Partial<MetaPage> {
  const words = Array.isArray(body.stop_words) ? body.stop_words.flatMap((w) => text(w, 60) || []).slice(0, 50) : undefined
  const values: Partial<MetaPage> = {
    check_minutes: oneOf(body.check_minutes, [1, 5, 15, 30]),
    tell_who: oneOf(body.tell_who, ['admins', 'owner', 'team'] as const),
    quiet_hours: oneOf(body.quiet_hours, [0, 6, 12, 24]),
    chats_to: 'chats_to' in body ? readGiveTo(body.chats_to) : undefined,
    reply_day: text(body.reply_day, 1000),
    reply_night: text(body.reply_night, 1000),
    // An empty list would stop nobody: back to the usual words.
    stop_words: words && (words.length ? words : null),
    stop_reply: text(body.stop_reply, 1000),
    ...Object.fromEntries((['messages_on', 'instagram_on', 'comments_on', 'ai_on', 'tell_stop', 'new_forms_on', 'reply_on', 'stop_on'] as const)
      .flatMap((key) => (typeof body[key] === 'boolean' ? [[key, body[key]]] : []))),
  }
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))
}

/** Switches the parts of a Page on or off, and saves its settings. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const pageId = String(body.page_id ?? '')
    const token = await metaToken(supabaseAdmin(), accountId)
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

    const values = readSettings(body)
    if (typeof body.leads_on === 'boolean') {
      values.leads_on = body.leads_on
      if (body.leads_on && !saved?.leads_on) values.leads_since = new Date().toISOString()
      if (!body.leads_on) Object.assign(values, { leads_problem: null, leads_failing_since: null, stop_told_at: null })
    }

    const db = supabaseAdmin()
    const { data, error } = await db.from('meta_pages')
      .upsert({ ...(saved ? { id: saved.id } : {}), account_id: accountId, page_id: pageId, name, ...values })
      .select('*').single()
    // Unique: another account works with this Page.
    if (error?.code === '23505') return NextResponse.json({ error: 'taken' }, { status: 409 })
    if (error) throw new Error(error.message)
    await logTeam(accountId, userId, 'Data', 'meta_page')
    const page = data as MetaPage
    if ((['leads_on', 'messages_on', 'instagram_on', 'comments_on'] as const).some((key) => values[key] !== undefined)) {
      const connected = await connectPage(db, page, token, `${siteBaseUrl(request)}/api/whatsapp/webhook`)
      const { error: saveError } = await db.from('meta_pages').update(connected.values).eq('id', page.id)
      if (saveError) throw new Error(saveError.message)
    }
    if (values.leads_on) await syncLeads(db, page)
    return NextResponse.json({ page: (await savedPages(supabase, accountId)).find((page) => page.page_id === pageId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
