import { NextResponse } from 'next/server'

import { readNews, readPaid, signedByRazorpay } from '@/lib/billing/razorpay'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** Razorpay tells how an agency's monthly payment goes, and who filled a calling balance. It repeats what does not get a 2xx. */
export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET
  const body = await request.text()
  if (!secret || !signedByRazorpay(body, request.headers.get('x-razorpay-signature'), secret)) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 })
  }
  const event = JSON.parse(body)
  const news = readNews(event)
  const paid = readPaid(event)
  if (!news && !paid) return NextResponse.json({ ok: true })
  const { error } = news
    ? await supabaseAdmin().rpc('agency_paid', { p_subscription: news.id, p_status: news.status, p_until: news.until })
    : await supabaseAdmin().rpc('call_recharge_paid', { p_recharge: paid!.id, p_payment: paid!.payment, p_paise: paid!.paise })
  if (error) {
    console.error('[razorpay webhook]', error)
    return NextResponse.json({ error: 'not saved' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
