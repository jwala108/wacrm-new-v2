import type { SupabaseClient } from '@supabase/supabase-js'

export type OptOutSource = 'keyword' | 'whatsapp' | 'manual'

// The whole message must be one of these: "don't stop the order" is not
// an opt-out. "stop promotions" is the label of Meta's own opt-out button.
export const STOP_WORDS: ReadonlySet<string> = new Set([
  'stop',
  'stop all',
  'stop messages',
  'stop promotions',
  'unsubscribe',
  'opt out',
  'optout',
  'opt-out',
  'band karo',
  'message band karo',
  'messages band karo',
  'msg band karo',
  'message mat bhejo',
  'msg mat bhejo',
  'बंद करो',
  'मैसेज बंद करो',
  'मैसेज मत भेजो',
])
const START_WORDS = new Set([
  'start',
  'unstop',
  'subscribe',
  'opt in',
  'optin',
  'opt-in',
  'शुरू करो',
])

const plain = (text: string) =>
  text.trim().toLowerCase().replace(/[.!।]+$/u, '').replace(/\s+/g, ' ').trim()

/** `stopWords`: the business chose its own words for this channel. */
export function optOutIntent(text: string | null | undefined, stopWords?: string[] | null): 'stop' | 'start' | null {
  const words = plain(text ?? '')
  if (stopWords ? words && stopWords.some((word) => plain(word) === words) : STOP_WORDS.has(words)) return 'stop'
  if (START_WORDS.has(words)) return 'start'
  return null
}

/** Sent to the customer, whatever language the dashboard is in. */
export const OPTED_OUT_REPLY =
  "Done. You won't get offers or updates from us any more. You can still message us here any time. To get them again, reply START."
export const OPTED_IN_REPLY = "You're back on our list. Reply STOP any time to leave it."

/**
 * Opt a contact out, or back in with `source` null. Returns whether that
 * changed anything, so a second STOP gets no second confirmation.
 */
export async function setOptOut(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  source: OptOutSource | null,
): Promise<boolean> {
  const update = db
    .from('contacts')
    .update({
      opted_out_at: source ? new Date().toISOString() : null,
      opted_out_source: source,
    })
    .eq('id', contactId)
    .eq('account_id', accountId)
  const { data, error } = await (
    source ? update.is('opted_out_at', null) : update.not('opted_out_at', 'is', null)
  ).select('id')
  if (error) throw new Error(`opt-out update failed: ${error.message}`)
  return (data ?? []).length > 0
}
