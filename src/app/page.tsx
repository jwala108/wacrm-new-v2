import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { hostOf } from '@/lib/landing/open'

export default async function RootPage() {
  // A landing page domain without a path: a customer, not a colleague.
  const db = supabaseAdmin()
  const { data: domain } = await db
    .from('landing_domains').select('account_id').eq('domain', hostOf(await headers())).eq('is_ok', true).maybeSingle()
  if (!domain) redirect('/dashboard')
  const { data: page } = await db
    .from('landing_pages').select('slug').eq('account_id', domain.account_id).eq('is_on', true)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!page) notFound()
  redirect(`/p/${page.slug}`)
}
