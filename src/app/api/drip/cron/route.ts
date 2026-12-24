import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { runDueDrips } from '@/lib/drip/runner'

export const maxDuration = 300

/** Sends drip and follow-up messages that are due. Called by the timer (migration 089). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  // The timer does not wait for a long send.
  after(() => runDueDrips(db))
  return NextResponse.json({ ok: true }, { status: 202 })
}
