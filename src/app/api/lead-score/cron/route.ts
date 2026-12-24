import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { scoreDueLeads } from '@/lib/ai/score-reader'

export const maxDuration = 300

/** Scores the leads that wrote something new. Called by the timer (migration 095). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(() => scoreDueLeads(db))
  return NextResponse.json({ ok: true }, { status: 202 })
}
