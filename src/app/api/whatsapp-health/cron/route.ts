import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { syncMetaCosts } from '@/lib/billing/meta-costs'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { watchWhatsApp } from '@/lib/whatsapp/health-watch'

export const maxDuration = 60

/** Looks whether WhatsApp still works, and once a day what it cost. Called every 5 minutes by the timer (migration 126). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(() => Promise.all([watchWhatsApp(db), syncMetaCosts(db)]))
  return NextResponse.json({ ok: true }, { status: 202 })
}
