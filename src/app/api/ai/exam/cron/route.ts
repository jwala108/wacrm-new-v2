import { after, NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { workExams } from '@/lib/exam/run'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export const maxDuration = 300

/** Goes on with the exams that are not finished. Called by the timer (migration 199). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  after(() => workExams(db))
  return NextResponse.json({ ok: true }, { status: 202 })
}
