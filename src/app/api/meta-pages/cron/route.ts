import { after, NextResponse } from 'next/server'

import { metaToken } from '@/lib/ads/access'
import { sendCommentAnswers } from '@/lib/channels/comment-answers'
import { connectPage } from '@/lib/channels/connect'
import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import type { MetaPage } from '@/lib/meta-pages/pages'
import { sendFormMessages, syncLeads } from '@/lib/meta-pages/sync-leads'
import { watchPage } from '@/lib/meta-pages/watch'
import { siteBaseUrl } from '@/lib/site-url'

export const maxDuration = 300

/** As in run_form_leads(): half a minute less, or a check that started late skips a turn. */
const isDue = (page: MetaPage) =>
  page.leads_on && (!page.leads_tried_at || Date.now() - Date.parse(page.leads_tried_at) >= page.check_minutes * 60_000 - 30_000)

/** Reads missed form leads and sends what was put off. Called by the timer (migration 131). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  const webhook = `${siteBaseUrl(request)}/api/whatsapp/webhook`
  after(async () => {
    const pages = async () => {
      const { data, error } = await db
        .from('meta_pages').select('*, accounts!inner(disabled_at)')
        .or('leads_on.eq.true,messages_on.eq.true,instagram_on.eq.true,comments_on.eq.true').is('accounts.disabled_at', null)
      if (error) return console.error('[form-leads]', error.message)
      for (const page of data as MetaPage[]) {
        // Switched on before each part was connected on its own.
        if (!page.connected_at) {
          const token = await metaToken(db, page.account_id)
          if (token) await db.from('meta_pages').update((await connectPage(db, page, token, webhook)).values).eq('id', page.id)
        }
        if (!isDue(page)) continue
        // Taken before reading: the next minute's run must not read the same.
        await db.from('meta_pages').update({ leads_tried_at: new Date().toISOString() }).eq('id', page.id)
        await syncLeads(db, page)
        await watchPage(db, page.id)
      }
    }
    const done = await Promise.allSettled([sendCommentAnswers(db), sendFormMessages(db), pages()])
    for (const d of done) if (d.status === 'rejected') console.error('[form-leads] timer:', d.reason)
  })
  return NextResponse.json({ ok: true }, { status: 202 })
}
