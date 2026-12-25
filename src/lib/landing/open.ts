import type { NextRequest } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { isInTime, type LandingPage } from './page'

/** On every answer of /p/…, so that a new domain can be recognised as ours. */
export const LANDING_HEADER = 'X-Landing'

export const hostOf = (headers: Headers) =>
  (headers.get('x-forwarded-host') ?? headers.get('host') ?? '').split(/[,:]/)[0].trim().toLowerCase()

/** The page behind a public link, while it is on. */
export async function openPage(request: NextRequest, { params }: { params: Promise<{ slug: string }> }): Promise<LandingPage | null> {
  const db = supabaseAdmin()
  const [{ data, error }, { data: domain }] = await Promise.all([
    db.from('landing_pages')
      .select('*, accounts!inner(disabled_at)')
      .eq('slug', (await params).slug.toLowerCase())
      .eq('is_on', true)
      .is('accounts.disabled_at', null)
      .maybeSingle(),
    db.from('landing_domains').select('account_id').eq('domain', hostOf(request.headers)).eq('is_ok', true).maybeSingle(),
  ])
  if (error) throw new Error(error.message)
  const page = data as LandingPage | null
  // Nobody's page shows under somebody else's domain.
  return page && isInTime(page) && (!domain || domain.account_id === page.account_id) ? page : null
}
