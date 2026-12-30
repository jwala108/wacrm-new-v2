import type { SupabaseClient } from '@supabase/supabase-js'
import { aiCost, soldCost } from '@/lib/billing/prices'
import type { AiUsage, ProviderConfig } from './types'
import type { AiUsageMode } from './usage-modes'

export interface LogAiUsageArgs {
  accountId: string
  /** Null for a draft not tied to one thread, or when the row was
   *  deleted between generation and logging. */
  conversationId: string | null
  mode: AiUsageMode
  config: Pick<ProviderConfig, 'provider' | 'model' | 'sold'>
  /** Provider usage; a no-op when null (nothing worth recording). */
  usage: AiUsage | null
}

/** What one call costs the account, and the platform. */
export const callCost = ({ model, sold }: Pick<ProviderConfig, 'model' | 'sold'>, usage: AiUsage) =>
  sold?.billed ? soldCost(sold, usage) : aiCost(model, usage)

/**
 * Best-effort append to `ai_usage_log` — one row per LLM call, for cost
 * visibility and for the monthly bill. NEVER throws: usage accounting
 * must not fail a reply the customer is waiting on, so any DB error is
 * logged and swallowed. Skips entirely when the provider didn't report
 * usage (we'd only be writing zeros).
 *
 * Pass the service-role admin client from the webhook, or the RLS-scoped
 * SSR client from a route — writes land either way (there's no
 * `authenticated` INSERT policy, so an SSR write relies on the service
 * role; callers that must persist from a route should pass the admin
 * client).
 */
export async function logAiUsage(
  db: SupabaseClient,
  args: LogAiUsageArgs,
): Promise<void> {
  if (!args.usage) return
  const { provider, model, sold } = args.config
  try {
    const row = {
      account_id: args.accountId,
      conversation_id: args.conversationId,
      mode: args.mode,
      // Whose model it is stays with the owner of the key.
      provider: sold ? 'platform' : provider,
      model: sold ? sold.name : model,
      prompt_tokens: args.usage.promptTokens,
      completion_tokens: args.usage.completionTokens,
      total_tokens: args.usage.totalTokens,
      ...callCost(args.config, args.usage),
      ...(sold ? { model_id: sold.id, agency_id: sold.agencyId, billed: sold.billed } : {}),
    }
    let { error } = await db.from('ai_usage_log').insert(row)
    // The chat was deleted meanwhile; the reply still costs.
    if (error?.code === '23503' && row.conversation_id) ({ error } = await db.from('ai_usage_log').insert({ ...row, conversation_id: null }))
    if (error) {
      console.error('[ai usage] log insert failed:', error)
    }
  } catch (err) {
    console.error('[ai usage] log insert threw:', err)
  }
}
