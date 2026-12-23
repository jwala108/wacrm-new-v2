import { NextResponse } from 'next/server'

import { refuseUnlessCron } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { pushNotification } from '@/lib/push/send'

/** Called by the database for each new notification (migration 083). */
export async function GET(request: Request) {
  const db = supabaseAdmin()
  const refused = await refuseUnlessCron(request, db)
  if (refused) return refused
  const id = new URL(request.url).searchParams.get('notification')
  if (!id) return NextResponse.json({ error: 'notification is required' }, { status: 400 })
  return NextResponse.json({ sent: await pushNotification(db, id) })
}
