import { metaApiBase } from '@/lib/whatsapp/meta-version'
import { throwMetaError } from '@/lib/whatsapp/meta-api'
import { readLookup, type Seen } from './bill'
import type { StoreBill } from './types'

const META_API_BASE = metaApiBase()

// The two calls about money. A stand-in answers them in the tests.

export async function lookupBill(bill: Pick<StoreBill, 'phone_number_id' | 'configuration' | 'reference_id'>, accessToken: string): Promise<Seen> {
  const url = `${META_API_BASE}/${bill.phone_number_id}/payments/${encodeURIComponent(bill.configuration)}/${encodeURIComponent(bill.reference_id)}`
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) })
  if (!response.ok) await throwMetaError(response, `Payment lookup failed: ${response.status}`)
  return readLookup(await response.json(), bill.reference_id)
}

export async function refundBill(
  bill: Pick<StoreBill, 'phone_number_id' | 'configuration' | 'reference_id'>,
  amountPaise: number,
  accessToken: string,
): Promise<{ id: string | null; status: 'pending' | 'done' | 'failed' }> {
  const response = await fetch(`${META_API_BASE}/${bill.phone_number_id}/payments_refund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      reference_id: bill.reference_id,
      speed: 'normal',
      payment_config_id: bill.configuration,
      amount: { currency: 'INR', value: String(amountPaise), offset: '100' },
    }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) await throwMetaError(response, `Refund failed: ${response.status}`)
  const data = (await response.json()) as { id?: string; status?: string }
  return { id: data.id ?? null, status: data.status === 'completed' ? 'done' : data.status === 'failed' ? 'failed' : 'pending' }
}

/** How a payment configuration stands in WhatsApp Manager: "Active", or what is still to do there. Null: Meta did not say. */
export async function configurationStatus(wabaId: string, name: string, accessToken: string): Promise<string | null> {
  const response = await fetch(`${META_API_BASE}/${wabaId}/payment_configuration/${encodeURIComponent(name)}`, {
    headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  if (!response) return null
  const body = (await response.json().catch(() => null)) as { data?: Named | Named[]; error?: { code?: number } } | null
  // 190: the token of WhatsApp does not work, which is told elsewhere.
  if (!response.ok) return response.status < 500 && body?.error?.code !== 190 ? 'Not found' : null
  const found = [body?.data ?? []].flat().flatMap((d) => d.payment_configurations ?? d).find((d) => d.configuration_name === name)
  return found?.status?.replace(/_/g, ' ') ?? 'Not found'
}

interface Named { configuration_name?: string; status?: string; payment_configurations?: Named[] }
