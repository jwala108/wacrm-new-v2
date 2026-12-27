// The few Razorpay calls behind an agency's monthly plan.
// https://razorpay.com/docs/api/payments/subscriptions/

import { createHmac } from 'node:crypto'

import { timingSafeHexEqual } from '@/lib/api-keys/keys'

/** True when the platform has set up its Razorpay account. */
export const paymentsReady = () =>
  Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET && process.env.RAZORPAY_WEBHOOK_SECRET)

async function call<T>(path: string, body: unknown): Promise<T> {
  const key = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64')
  const answer = await fetch(`https://api.razorpay.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  })
  const data = await answer.json().catch(() => null)
  if (!answer.ok) throw new Error(`Razorpay ${path.split('/')[0]} ${answer.status}: ${data?.error?.description ?? 'no reason given'}`)
  return data as T
}

/** A monthly plan in rupees; its price can never change at Razorpay, so a new price makes a new plan. */
export const createPlan = (name: string, price: number) =>
  call<{ id: string }>('plans', { period: 'monthly', interval: 1, item: { name, amount: price * 100, currency: 'INR' } })

/** Ten years of months, until somebody stops it. `startAt`: not before the time already paid for. */
export const createSubscription = (planId: string, agencyId: string, startAt: Date | null) =>
  call<{ id: string; short_url: string; status: string }>('subscriptions', {
    plan_id: planId,
    total_count: 120,
    customer_notify: true,
    notes: { agency_id: agencyId },
    ...(startAt && { start_at: Math.floor(startAt.getTime() / 1000) }),
  })

export const cancelSubscription = (id: string, atMonthEnd: boolean) =>
  call(`subscriptions/${encodeURIComponent(id)}/cancel`, { cancel_at_cycle_end: atMonthEnd })

export function signedByRazorpay(rawBody: string, signature: string | null, secret: string): boolean {
  return !!signature && timingSafeHexEqual(createHmac('sha256', secret).update(rawBody).digest('hex'), signature)
}

/** What one webhook says about a subscription, or null when it is about something else. */
export function readNews(event: unknown): { id: string; status: string; until: string | null } | null {
  const { event: name, payload } = (event ?? {}) as {
    event?: unknown
    payload?: { subscription?: { entity?: { id?: unknown; status?: unknown; current_end?: unknown } } }
  }
  const sub = payload?.subscription?.entity
  if (typeof name !== 'string' || !name.startsWith('subscription.') || typeof sub?.id !== 'string' || typeof sub.status !== 'string') return null
  return {
    id: sub.id,
    status: sub.status,
    // Only a payment moves the paid time.
    until: name === 'subscription.charged' && typeof sub.current_end === 'number' ? new Date(sub.current_end * 1000).toISOString() : null,
  }
}
