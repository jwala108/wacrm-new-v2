import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { hostOf } from '@/lib/landing/open'
import { isInTime } from '@/lib/landing/page'

export default async function RootPage() {
  // A landing page domain without a path: a customer, not a colleague.
  const host = hostOf(await headers()) // first, so that the build does not run this page
  const db = supabaseAdmin()
  const { data: domain } = await db
    .from('landing_domains').select('account_id').eq('domain', host).eq('is_ok', true).maybeSingle()
  if (!domain) redirect('/dashboard')
  const { data: pages } = await db
    .from('landing_pages').select('slug, starts_at, ends_at').eq('account_id', domain.account_id).eq('is_on', true)
    .order('created_at', { ascending: false })
  const page = pages?.find((p) => isInTime(p))
  if (!page) notFound()
  redirect(`/p/${page.slug}`)
}
