import type { SupabaseClient } from '@supabase/supabase-js'

import { isSignedByAccountApp, type AppBindingConfig } from '@/lib/whatsapp/app-binding'
import type { WebhookSigner } from '@/lib/whatsapp/webhook-signature'
import { checkBill } from './orders'
import { runSends } from './sends'
import type { StoreBill } from './types'

/** The accounts of a WhatsApp Business account; only those whose own app signed the delivery. */
export async function accountsOfWaba(db: SupabaseClient, wabaId: string | undefined, signer: WebhookSigner): Promise<string[]> {
  if (!wabaId) return []
  const { data, error } = await db.from('whatsapp_config').select('*').eq('waba_id', wabaId)
  if (error) console.error('[store] whatsapp_config lookup failed:', error.message)
  const ids: string[] = []
  for (const config of (data ?? []) as AppBindingConfig[]) if (await isSignedByAccountApp(db, config, signer)) ids.push(config.account_id)
  return ids
}

/** Something happened to a bill. What, is asked from Meta: this message alone proves nothing. */
export async function handleStorePayment(db: SupabaseClient, accountId: string, referenceId: string | undefined): Promise<void> {
  if (!referenceId) return
  try {
    const { data, error } = await db.from('store_bills').select('*').eq('account_id', accountId).eq('reference_id', referenceId).maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return
    await checkBill(db, data as StoreBill)
    await runSends(db, data.order_id)
  } catch (err) {
    // The timer asks again.
    console.error('[store] payment webhook failed:', err instanceof Error ? err.message : err)
  }
}

/** Razorpay was cut off, or is back. While it is off, no bill goes out that nobody can pay. */
export async function handlePaymentConfiguration(db: SupabaseClient, accountId: string, value: unknown): Promise<void> {
  const { configuration_name: name, status } = (value ?? {}) as { configuration_name?: string; status?: string }
  if (!name || !status) return
  const works = /^active$/i.test(status.trim())
  const { data, error } = await db.from('store_settings').update({ payment_problem: works ? null : status.slice(0, 200) })
    .eq('account_id', accountId).eq('configuration', name).eq('payment_on', true).select('account:accounts(owner_user_id)').maybeSingle()
  if (error) console.error('[store] payment configuration not saved:', error.message)
  if (error || !data || works) return
  const owner = (data.account as unknown as { owner_user_id: string }).owner_user_id
  const { error: untold } = await db.from('notifications').insert({ account_id: accountId, user_id: owner, type: 'store_problem', title: name.slice(0, 100), body: status.slice(0, 200) })
  if (untold) console.error('[store] owner not told:', untold.message)
}
