import { NextResponse } from 'next/server'

import { badRequest, freshPage, withPage } from '@/lib/meta-pages/guard'
import { syncLeads } from '@/lib/meta-pages/sync-leads'

export const maxDuration = 300

/** "Check now": looks for leads Meta did not tell of. */
export const POST = (request: Request) => withPage(request, async ({ page, account, db }) => {
  if (!page.leads_on) return badRequest()
  const added = await syncLeads(db, page)
  return NextResponse.json({ added, page: await freshPage(account, page) })
})
