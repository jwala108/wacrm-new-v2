import { NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { removeDeadMedia } from '@/lib/storage/dead-media'

/** Files of leads deleted for good. Called by the timer (migration 203). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  await removeDeadMedia(db)
  return NextResponse.json({ ok: true })
}
