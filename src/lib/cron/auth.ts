import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

function sameSecret(supplied: string, expected: string | null | undefined): boolean {
  if (!expected) return false
  const a = Buffer.from(supplied)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Gate for the endpoints a timer calls. The `x-cron-secret` header must
 * match AUTOMATION_CRON_SECRET (an outside scheduler) or the secret the
 * database made for its own timer (`app_runtime`, migration 080).
 *
 * Returns the response to send when the caller is refused, else null.
 */
export async function refuseUnlessCron(
  request: Request,
  db: SupabaseClient,
): Promise<NextResponse | null> {
  const supplied = request.headers.get('x-cron-secret') ?? ''
  if (supplied) {
    if (sameSecret(supplied, process.env.AUTOMATION_CRON_SECRET)) return null
    const { data, error } = await db.from('app_runtime').select('cron_secret').maybeSingle()
    if (error) console.error('[cron] secret lookup failed:', error.message)
    else if (sameSecret(supplied, data?.cron_secret as string | undefined)) return null
  }
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
