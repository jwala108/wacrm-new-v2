import { after, NextResponse } from 'next/server'

import { watchAds } from '@/lib/ads/watch'
import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export const maxDuration = 300

/** Looks after the ads. Called once an hour by the timer (migration 100). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(() => watchAds(db))
  return NextResponse.json({ ok: true }, { status: 202 })
}
