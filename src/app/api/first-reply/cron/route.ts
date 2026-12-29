import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { runDueFirstReplies } from '@/lib/first-reply/runner'

export const maxDuration = 300

/** Sends the first replies that are due. Called by the timer (migration 196). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  // The timer does not wait for a long send.
  after(() => runDueFirstReplies(db))
  return NextResponse.json({ ok: true }, { status: 202 })
}
