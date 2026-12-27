// The AI calls of one lead.
// GET ?contact=… → LeadCalls
// PUT { contactId, mayCall } → 200: this number may, or may not, be called

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import type { LeadCalls } from '@/lib/calling/calls'
import { visibleLead } from '@/lib/calling/guard'
import { listCalls, loadCalling } from '@/lib/calling/server'
import { featureOn } from '@/lib/features/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'

const notFound = () => NextResponse.json({ error: getT('Api.calling')('no_lead') }, { status: 404 })

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const lead = await visibleLead(supabase, new URL(request.url).searchParams.get('contact'))
    if (!lead) return notFound()
    const db = supabaseAdmin()
    const [on, calling, calls, consent] = await Promise.all([
      featureOn(db, accountId, 'ai_calling'),
      loadCalling(db, accountId),
      listCalls(db, accountId, lead.id),
      db.from('call_consents').select('may_call').eq('account_id', accountId).eq('phone', `+${normalizePhone(lead.phone ?? '')}`).maybeSingle(),
    ])
    if (consent.error) throw consent.error
    const model = calling.models.find((m) => m.id === calling.settings.model_id)
    return NextResponse.json({
      ready: on && calling.ready,
      mayCall: consent.data?.may_call ?? null,
      model: model?.name ?? null,
      price: model?.price ?? 0,
      calls,
    } satisfies LeadCalls)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const body = await request.json().catch(() => null)
    if (typeof body?.mayCall !== 'boolean') return NextResponse.json({ error: getT('Api')('common.invalidRequestBody') }, { status: 400 })
    const lead = await visibleLead(supabase, body.contactId)
    if (!lead?.phone) return notFound()
    const { error } = await supabaseAdmin().from('call_consents').upsert({
      account_id: accountId, phone: `+${normalizePhone(lead.phone)}`, may_call: body.mayCall, said_at: new Date().toISOString(), noted_by: userId,
    })
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
