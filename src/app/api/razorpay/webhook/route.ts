import { NextResponse } from 'next/server'

import { readNews, readPaid, signedByRazorpay } from '@/lib/billing/razorpay'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** A monthly AI bill, or a calling balance from before there were bills. */
async function payForBill({ id, payment, paise }: NonNullable<ReturnType<typeof readPaid>>) {
  const bill = await supabaseAdmin().rpc('ai_bill_paid', { p_bill: id, p_payment: payment, p_paise: paise })
  return bill.error || bill.data ? bill : supabaseAdmin().rpc('call_recharge_paid', { p_recharge: id, p_payment: payment, p_paise: paise })
}

/** Razorpay tells how an agency's monthly payment goes, and who paid an AI bill. It repeats what does not get a 2xx. */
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
    : await payForBill(paid!)
  if (error) {
    console.error('[razorpay webhook]', error)
    return NextResponse.json({ error: 'not saved' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
