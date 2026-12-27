import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { scoreDueLeads } from '@/lib/ai/score-reader'
import { checkDueStages } from '@/lib/ai/stage-reader'

export const maxDuration = 300

/** Scores the leads that wrote something new and marks their stage. Called by the timer (migrations 095, 195). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(async () => {
    const jobs = await Promise.allSettled([checkDueStages(db), scoreDueLeads(db)])
    for (const job of jobs) if (job.status === 'rejected') console.error('[lead-score]', job.reason)
  })
  return NextResponse.json({ ok: true }, { status: 202 })
}
