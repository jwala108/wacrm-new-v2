import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { watchWhatsApp } from '@/lib/whatsapp/health-watch'

export const maxDuration = 60

/** Looks whether WhatsApp still works. Called every 5 minutes by the timer (migration 126). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(() => watchWhatsApp(db))
  return NextResponse.json({ ok: true }, { status: 202 })
}
