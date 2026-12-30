import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { workStore } from '@/lib/store/sends'

export const maxDuration = 300

/** Bills to look up, messages that are due, files to delete. Called by the timer (migration 202). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(() => workStore(db))
  return NextResponse.json({ ok: true }, { status: 202 })
}
