import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import type { MetaPage } from '@/lib/meta-pages/pages'
import { syncLeads } from '@/lib/meta-pages/sync-leads'

export const maxDuration = 300

/** Reads new form leads. Called every 5 minutes by the timer (migration 103). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(async () => {
    const { data, error } = await db
      .from('meta_pages').select('*, accounts!inner(disabled_at)').eq('leads_on', true).is('accounts.disabled_at', null)
    if (error) return console.error('[form-leads]', error.message)
    for (const page of data as MetaPage[]) await syncLeads(db, page)
  })
  return NextResponse.json({ ok: true }, { status: 202 })
}
