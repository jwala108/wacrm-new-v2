import type { SupabaseClient } from '@supabase/supabase-js'

import { loadAiConfig } from '@/lib/ai/config'
import { buildConversationContext } from '@/lib/ai/context'
import { loadCustomerContext } from '@/lib/ai/customer'
import { buildSystemPrompt, SILENT_SENTINEL } from '@/lib/ai/defaults'
import { generateReplyWithRetry } from '@/lib/ai/generate'
import { effectiveInstructions } from '@/lib/ai/instructions'
import { recentCustomerText } from '@/lib/ai/query'
import { buildKnowledgeBlock } from '@/lib/ai/sections'
import { logAiUsage } from '@/lib/ai/usage'
import { refuseUnpaid } from '@/lib/billing/stopped'

/** The follow-up in the AI's words, or null when it finds none is wanted. */
export async function writeFirstReply(
  db: SupabaseClient,
  due: { account_id: string; contact_id: string; conversation_id: string; hint: string },
): Promise<string | null> {
  const config = await loadAiConfig(db, due.account_id)
  if (!config) throw new Error('The AI is not connected')
  await refuseUnpaid(db, due.account_id, config)
  const messages = await buildConversationContext(db, due.conversation_id)
  const [knowledge, customer] = await Promise.all([
    buildKnowledgeBlock(db, due.account_id, config, recentCustomerText(messages)),
    loadCustomerContext(db, due.account_id, due.contact_id),
  ])
  const systemPrompt = [
    buildSystemPrompt({
      userPrompt: effectiveInstructions(config.systemPrompt),
      mode: 'draft',
      knowledge: knowledge.text,
      customer,
      chatStarted: true,
    }),
    'The customer has gone quiet. Write one short, friendly follow-up to the last message of the business, in the language the customer used. ' +
      'It goes out by itself, so never promise that you will check something. ' +
      `If the customer refused, asked not to be written to, or has nothing left to answer, reply with exactly ${SILENT_SENTINEL} and nothing else.`,
    ...(due.hint.trim() ? [`What the business wants in this follow-up:\n${due.hint.trim()}`] : []),
  ].join('\n\n')
  // Some providers refuse a chat that ends with the business.
  messages.push({ role: 'user', content: '(no answer yet)' })

  const { text, handoff, silent, usage } = await generateReplyWithRetry({ config, systemPrompt, messages })
  await logAiUsage(db, {
    accountId: due.account_id,
    conversationId: due.conversation_id,
    mode: 'first_reply',
    config,
    usage,
  })
  return handoff || silent || !text ? null : text
}
