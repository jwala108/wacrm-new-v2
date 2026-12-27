import { NextResponse } from 'next/server'

import { readNews, signedByRazorpay } from '@/lib/billing/razorpay'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** Razorpay tells how an agency's monthly payment goes. It repeats what does not get a 2xx. */
export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET
  const body = await request.text()
  if (!secret || !signedByRazorpay(body, request.headers.get('x-razorpay-signature'), secret)) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 })
  }
  const news = readNews(JSON.parse(body))
  if (!news) return NextResponse.json({ ok: true })
  const { error } = await supabaseAdmin().rpc('agency_paid', { p_subscription: news.id, p_status: news.status, p_until: news.until })
  if (error) {
    console.error('[razorpay webhook]', error)
    return NextResponse.json({ error: 'not saved' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
