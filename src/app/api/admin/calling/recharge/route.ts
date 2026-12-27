// POST { amount } → { url }: the page where an agency fills its balance with the platform.

import { NextResponse } from 'next/server'

import { authorizeAgency } from '@/lib/admin/clients'
import { toErrorResponse } from '@/lib/auth/account'
import { paymentsReady } from '@/lib/billing/razorpay'
import { readRecharge } from '@/lib/calling/calls'
import { openRecharge } from '@/lib/calling/server'
import { getT } from '@/lib/i18n/translate'
import { siteBaseUrl } from '@/lib/site-url'

export async function POST(request: Request) {
  try {
    const auth = await authorizeAgency()
    if (auth instanceof Response) return auth
    const amount = readRecharge((await request.json().catch(() => null))?.amount)
    if (!amount) return NextResponse.json({ error: getT('Api.calling')('badAmount') }, { status: 400 })
    if (!paymentsReady()) return NextResponse.json({ error: getT('Api.admin')('paymentsNotReady') }, { status: 409 })
    const { db, agency, userId } = auth
    return NextResponse.json({ url: await openRecharge(db, { agencyId: agency.id, amount, userId, backUrl: `${siteBaseUrl(request)}/admin/calling?paid=1` }) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
