import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { workLabs } from '@/lib/lab/run'

export const maxDuration = 300

/** Goes on with the chats that are not finished. Called by the timer (migration 201). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(() => workLabs(db))
  return NextResponse.json({ ok: true }, { status: 202 })
}
