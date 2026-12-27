import { after, NextResponse } from 'next/server'

import { keepAdPictures } from '@/lib/ads/clicks'
import { supabaseAdmin } from '@/lib/capi/admin-client'
import { runDueEvents, runDueMoves } from '@/lib/capi/dispatch'
import { refuseUnlessCron } from '@/lib/cron/auth'

export const maxDuration = 300

/** Sends events that are due and keeps ad pictures. Called by the timer (migration 106). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  const until = Date.now() + 240_000
  after(async () => {
    const jobs = await Promise.allSettled([runDueMoves(db, until), runDueEvents(db, until), keepAdPictures(db, until)])
    for (const job of jobs) if (job.status === 'rejected') console.error('[ad-events]', job.reason)
  })
  return NextResponse.json({ ok: true }, { status: 202 })
}
