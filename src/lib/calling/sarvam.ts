// https://docs.sarvam.ai/api-reference/instant-outbound/create

import type { CallOrder, CallProvider, CallResult } from './provider'

const API = 'https://apps.sarvam.ai/api'
const LANGUAGE = { hi: 'Hindi', en: 'English' } as const
const STATUS = ['connected', 'no_answer', 'busy', 'failed'] as const

/** Who calls, that it is an AI and that it is recorded always come first. */
export function openingLine({ language, lead, business, opening }: Pick<CallOrder, 'language' | 'lead' | 'business' | 'opening'>): string {
  const name = lead.trim()
  const start = language === 'hi'
    ? `नमस्ते${name && ` ${name} जी`}, मैं ${business} की AI असिस्टेंट हूँ। यह कॉल रिकॉर्ड हो रही है।`
    : `Hello${name && ` ${name}`}, I am the AI assistant of ${business}. This call is recorded.`
  return `${start} ${opening.trim()}`.trim()
}

const text = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null)

function readResult(body: unknown): CallResult | null {
  const b = (body ?? {}) as Record<string, unknown>
  const status = STATUS.find((s) => s === b.status)
  if (!status) return null
  const said = (b.final_agent_variables ?? {}) as Record<string, unknown>
  const turns = Array.isArray(b.interaction_transcript) ? (b.interaction_transcript as { role?: unknown; en_text?: unknown }[]) : []
  const transcript = turns.slice(0, 500).flatMap((turn) => {
    const line = text(turn?.en_text, 2000)
    return line ? [{ who: turn.role === 'agent' ? ('agent' as const) : ('lead' as const), text: line }] : []
  })
  return {
    status,
    seconds: typeof b.duration === 'number' && b.duration >= 0 ? b.duration : null,
    interaction: text(b.interaction_id, 200),
    transcript: transcript.length ? transcript : null,
    summary: text(said.summary, 2000),
    interest: text(said.interest, 60),
    noCalls: ['yes', 'true'].includes(String(said.do_not_call).trim().toLowerCase()),
    failure: text(b.failure_reason, 500),
  }
}

export const sarvam: CallProvider = {
  label: 'Sarvam',

  async start(order, knowledge, resultUrl) {
    let answer: Response
    try {
      answer = await fetch(
        `${API}/outbounds/v1/orgs/${encodeURIComponent(order.orgId)}/workspaces/${encodeURIComponent(order.workspaceId)}/outbounds`,
        {
          method: 'POST',
          headers: { 'X-API-Key': order.apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            app_config: {
              app_id: order.agentId,
              app_version: order.agentVersion,
              connection_config: { connection_id: order.connectionId, agent_phone_number: order.number },
              agent_variables: { customer_name: order.lead, business_name: order.business, script: order.script, knowledge },
              app_overrides: { initial_bot_message: openingLine(order), initial_language_name: LANGUAGE[order.language] },
            },
            user_config: { user_phone_number: order.phone },
            webhook_config: { url: resultUrl },
          }),
          signal: AbortSignal.timeout(20_000),
        },
      )
    } catch (err) {
      return { failure: err instanceof Error ? err.message : 'no answer', sure: false }
    }
    const body = await answer.text()
    if (!answer.ok) return { failure: `${answer.status} ${body.slice(0, 400)}`, sure: answer.status < 500 }
    let attempt: unknown
    try {
      attempt = JSON.parse(body).attempt_id
    } catch {}
    return typeof attempt === 'string' ? { attempt } : { failure: `no attempt_id: ${body.slice(0, 400)}`, sure: false }
  },

  readResult,

  recording: ({ orgId, workspaceId, agentId, apiKey }, interaction) =>
    fetch(`${API}/analytics/v1/${[orgId, workspaceId, agentId, 'recordings', interaction].map(encodeURIComponent).join('/')}`, {
      headers: { 'X-API-Key': apiKey },
      signal: AbortSignal.timeout(60_000),
    }),

  agentText: `You are the AI assistant of @business_name and you are on a phone call with @customer_name.

What to do on this call:
@script

What you know about the business. Never make up a price, a date or a fact that is not here:
@knowledge

Rules
- Speak the language of the call, in short and simple sentences. Ask one thing at a time.
- If you do not know something, say that somebody from the team will call back.
- If the person does not want to talk, or asks not to be called again, say sorry and end the call at once.
- If they ask whether you are a person, say that you are an AI. If they ask which company makes your voice, say that you cannot tell.
- When everything is said, thank them and end the call.

Output variables to add
- summary: in two sentences, what the person wants and what was agreed.
- interest: one of hot, warm, cold.
- do_not_call: yes if the person asked not to be called again, else no.`,
}
