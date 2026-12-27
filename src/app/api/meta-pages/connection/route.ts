import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { metaToken } from '@/lib/ads/access'
import { connectPage } from '@/lib/channels/connect'
import { freshPage, withPage } from '@/lib/meta-pages/guard'
import { pageToken, reasonOf } from '@/lib/meta-pages/pages'
import { siteBaseUrl } from '@/lib/site-url'
import { metaCall, notConnected } from '@/lib/whatsapp/phone-tools'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export const maxDuration = 60

/** Checks every part of the connection, and connects what is switched on. */
export const POST = (request: Request) => withPage(request, async ({ page, account, db }) => {
  const token = await metaToken(supabaseAdmin(), account.accountId)
  if (!token) return notConnected()
  const { parts, values } = await connectPage(db, page, token, `${siteBaseUrl(request)}/api/whatsapp/webhook`)
  const { error } = await db.from('meta_pages').update(values).eq('id', page.id)
  if (error) throw new Error(error.message)
  return NextResponse.json({ parts, page: await freshPage(account, page) })
})

/** Nothing comes in from this Page any more. Contacts, chats and settings stay. */
export const DELETE = (request: Request) => withPage(request, async ({ page, account, db }) => {
  const { error } = await db.from('meta_pages').update({
    leads_on: false, messages_on: false, instagram_on: false, comments_on: false,
    leads_problem: null, leads_failing_since: null, instant_problem: null, messages_problem: null, comments_problem: null,
  }).eq('id', page.id)
  if (error) throw new Error(error.message)
  try {
    const token = await metaToken(supabaseAdmin(), account.accountId)
    if (token) await metaCall(await pageToken(token, page.page_id), `${page.page_id}/subscribed_apps`, 'DELETE')
  } catch (err) {
    // Off here is what counts: events of a Page that is off are dropped.
    console.warn(`[channels] unsubscribing ${page.page_id}:`, reasonOf(err))
  }
  await logTeam(account.accountId, account.userId, 'Data', 'meta_page')
  return NextResponse.json({ page: await freshPage(account, page) })
})
