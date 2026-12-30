import type { SupabaseClient } from '@supabase/supabase-js'

import { hasDraft } from '@/lib/ai/agent-draft'
import { loadAiConfig, modelConfig, soldModel } from '@/lib/ai/config'
import { callProvider } from '@/lib/ai/generate'
import { effectiveHandoffMessage } from '@/lib/ai/instructions'
import { loadKnowledgeSections } from '@/lib/ai/sections'
import { AiError, type AiUsage, type ProviderConfig } from '@/lib/ai/types'
import { callCost, logAiUsage } from '@/lib/ai/usage'
import { stoppedByLimit, unpaidFor } from '@/lib/billing/stopped'
import type { ExamText } from '@/lib/exam/judge'
import { agentReply, chars, examinerConfig, examText, knowledgeFor, modelRef, STOPPED } from '@/lib/exam/run'
import type { ExamModel } from '@/lib/exam/types'
import { customerPrompt, judgeMessage, judgePrompt, nextUp, readCustomer, readVerdict } from './judge'
import { MAX_TURNS, scoreOf, type LabChat, type LabCustomer, type LabMessage, type Language } from './types'

const AT_ONCE = 6
/** The function may run 300 s; what is left is for the last answers. */
const WORK_MS = 200_000
const ASK_MS = 45_000
// Room for a model that thinks first; only what is written is paid.
const ASK_TOKENS = 4_000
/** take_lab_chats() gives a chat out again after 180 s; this many seconds sooner after a failure. */
const AGAIN_IN_S = 20

export const CUSTOMER_COLUMNS = 'id, kind, name, about, good_end, lines, is_on, by_hand'
export async function loadCustomers(db: SupabaseClient, accountId: string): Promise<LabCustomer[]> {
  const { data, error } = await db.from('lab_customers').select(CUSTOMER_COLUMNS).eq('account_id', accountId).order('created_at').order('id')
  if (error) throw error
  // The ready ones first, whenever they were written.
  return (data as LabCustomer[]).sort((a, b) => Number(a.kind === null) - Number(b.kind === null))
}

/** Plays the customers and judges: the one model the platform chose, for everybody; without one, as in Exam. */
export async function judgeConfig(db: SupabaseClient, accountId: string): Promise<ProviderConfig | null> {
  const { data, error } = await db.rpc('platform_judge')
  if (error) throw error
  return (data ? await soldModel(db, accountId, data as string) : null) ?? examinerConfig(db, accountId)
}

/** In rupees, by who sends the bill. Null: the price of the model is not known. */
export interface LabCost {
  /** The monthly AI bill. */
  bill: number | null
  /** The AI company of the account's own key. */
  own: number | null
}

/** What a run will cost. The agent may run on another key than its judge; a key of the agency costs the account nothing. */
export function estimate(text: ExamText, customers: number, agent: ProviderConfig, judge: ProviderConfig): LabCost {
  // About 4 characters in a token; the fixed rules of the prompt are 1,800 tokens, a chat 600.
  const read = 1_800 + chars(text) / 4
  const sum: LabCost = { bill: 0, own: 0 }
  const add = (config: ProviderConfig, times: number, promptTokens: number, wrote: number) => {
    const at = config.sold?.billed ? 'bill' : config.sold ? null : 'own'
    if (!at) return
    const { cost_inr } = callCost(config, { promptTokens, completionTokens: wrote, totalTokens: promptTokens + wrote })
    const now = sum[at]
    sum[at] = now === null || cost_inr === null ? null : now + customers * times * cost_inr
  }
  add(agent, MAX_TURNS, read + 300, 250)
  add(judge, MAX_TURNS, 900, 80)
  add(judge, 1, read, 900)
  return sum
}

export class LabError extends Error {
  constructor(readonly code: 'running' | 'no_customers' | 'no_model' | 'stopped') {
    super(code)
  }
}

export interface LabPlan {
  text: ExamText
  isDraft: boolean
  agent: ProviderConfig
  judge: ProviderConfig
  customers: LabCustomer[]
}

/** What a run needs, for its price and for its start. `ids`: the chosen customers. */
export async function planLab(db: SupabaseClient, accountId: string, model: ExamModel | null, ids: string[]): Promise<LabPlan> {
  const isDraft = await hasDraft(db, accountId)
  const [text, agent, judge, all] = await Promise.all([
    examText(db, accountId, isDraft), model && modelConfig(db, accountId, modelRef(model)), judgeConfig(db, accountId), loadCustomers(db, accountId),
  ])
  if (!agent || !judge) throw new LabError('no_model')
  const customers = all.filter((c) => ids.includes(c.id))
  if (customers.length === 0) throw new LabError('no_customers')
  return { text, isDraft, agent, judge, customers }
}

/** Gives the id of the run; workLabs() holds the chats. */
export async function startLab(
  db: SupabaseClient,
  args: { accountId: string; userId: string; model: ExamModel; language: Language; plan: LabPlan },
): Promise<string> {
  const { accountId, plan } = args
  if ((await stoppedByLimit(db, 'ai', [accountId])).size || (await unpaidFor(db, accountId, [plan.agent, plan.judge]))) throw new LabError('stopped')
  const { data, error } = await db.rpc('start_lab', {
    p_run: { account_id: accountId, created_by: args.userId, language: args.language, model: args.model, is_draft: plan.isDraft, setup: { text: plan.text } },
    p_customers: plan.customers.map(({ id, kind, name, about, good_end, lines }) => ({ id, kind, name, about, good_end, lines })),
  })
  if (error?.code === '23505') throw new LabError('running')
  if (error) throw error
  return data as string
}

interface Work extends Pick<LabChat, 'id' | 'customer' | 'chat'> {
  run_id: string
  account_id: string
  tries: number
  cost: number
}
interface RunSetup {
  text: ExamText
  language: Language
  agent: ProviderConfig
  judge: ProviderConfig
  sections: { id: string; title: string }[]
  handoffMessage: string
  embeddingsApiKey: string | null
}

async function loadRun(db: SupabaseClient, runId: string, accountId: string): Promise<RunSetup> {
  const [run, judge, config, sections] = await Promise.all([
    db.from('lab_runs').select('model, language, setup').eq('id', runId).single(),
    judgeConfig(db, accountId),
    loadAiConfig(db, accountId, { requireActive: false }),
    loadKnowledgeSections(db, accountId, { draft: true }),
  ])
  if (run.error) throw run.error
  const agent = await modelConfig(db, accountId, modelRef(run.data.model as ExamModel))
  if (!agent || !judge) throw new AiError('The AI is not connected any more', { code: 'invalid_key' })
  if (await unpaidFor(db, accountId, [agent, judge])) throw new AiError(STOPPED, { code: 'invalid_key' })
  return {
    text: run.data.setup.text,
    language: run.data.language,
    agent,
    judge,
    sections: sections.map(({ id, title }) => ({ id, title })),
    handoffMessage: effectiveHandoffMessage(config?.handoffMessage),
    embeddingsApiKey: config?.embeddingsApiKey ?? null,
  }
}

/** Holds one chat to its end and judges it. Kept after every message, so it can go on elsewhere. */
async function holdChat(db: SupabaseClient, work: Work, run: RunSetup, until: number): Promise<void> {
  const { account_id: accountId, customer } = work
  const chat = [...work.chat]
  let cost = Number(work.cost)
  const paid = async (by: ProviderConfig, usage: AiUsage | null) => {
    if (!usage) return
    cost += callCost(by, usage).cost_inr ?? 0
    await logAiUsage(db, { accountId, conversationId: null, mode: 'lab', config: by, usage })
  }
  /** False when the run was stopped: nothing more is asked or paid. */
  const keep = async (change: Record<string, unknown>) => {
    const { data, error } = await db
      .from('lab_chats').update({ chat, cost, claimed_at: new Date().toISOString(), ...change }).eq('id', work.id).eq('status', 'working').select('run:lab_runs(status)').maybeSingle()
    if (error) throw error
    return (data?.run as unknown as { status: string } | null)?.status === 'running'
  }
  const ask = async (systemPrompt: string, content: string) => {
    // Before every message of a customer and the verdict: the run itself can use up the limit.
    if ((await stoppedByLimit(db, 'ai', [accountId])).size) throw new AiError(STOPPED, { code: 'invalid_key' })
    const said = await callProvider({ config: run.judge, systemPrompt, messages: [{ role: 'user', content }], maxTokens: ASK_TOKENS, timeoutMs: ASK_MS })
    await paid(run.judge, said.usage)
    return said.text
  }

  for (let next = nextUp(chat); next !== 'judge'; next = nextUp(chat)) {
    if (Date.now() > until) {
      // The next one goes on from here, and this was no failure.
      await keep({ status: 'waiting', tries: work.tries - 1 })
      return
    }
    if (next === 'customer') {
      const said = await ask(
        customerPrompt(customer, run.language),
        chat.length ? `The chat so far:\n${chat.map((m) => `${m.role === 'user' ? 'YOU' : 'AGENT'}: ${m.content}`).join('\n')}` : 'Write your first message.',
      )
      const message = readCustomer(said, chat.filter((m) => m.role === 'user').length + 1)
      if (!message) throw new Error('The test customer wrote nothing')
      chat.push(message)
    } else {
      const reply = await agentReply(db, accountId, run.agent, run.text, run, chat.map(({ role, content }) => ({ role, content })))
      await paid(run.agent, reply.usage)
      const message: LabMessage = { role: 'assistant', content: reply.handoff ? run.handoffMessage : reply.silent ? '' : reply.text }
      if (reply.handoff || reply.silent) message.end = reply.handoff ? 'handoff' : 'silent'
      chat.push(message)
    }
    if (!(await keep({}))) return
  }

  const asked = chat.filter((m) => m.role === 'user').map((m) => m.content).join('\n')
  const raw = await ask(judgePrompt({ instructions: run.text.instructions, knowledge: await knowledgeFor(db, accountId, run, run.text, asked) }), judgeMessage(customer, chat, run.handoffMessage))
  const verdict = readVerdict(raw, chat, run.sections)
  if (!verdict) {
    await keep({})
    throw new Error('The chat could not be judged')
  }
  const { score } = scoreOf(verdict.parts, verdict.findings)
  await keep({ status: 'done', parts: verdict.parts, findings: verdict.findings, summary: verdict.summary, score, problem: null })
}

/** Works through what is waiting until it is done or the time is up; the timer goes on from there. */
export async function workLabs(db: SupabaseClient, runId?: string): Promise<void> {
  const until = Date.now() + WORK_MS
  const runs = new Map<string, Promise<RunSetup>>()
  const worker = async () => {
    while (Date.now() < until) {
      const { data, error } = await db.rpc('take_lab_chats', { p_limit: 1, p_run: runId ?? null })
      if (error) throw error
      const [work] = data as Work[]
      if (!work) return
      try {
        if (!runs.has(work.run_id)) runs.set(work.run_id, loadRun(db, work.run_id, work.account_id))
        await holdChat(db, work, await runs.get(work.run_id)!, until)
      } catch (err) {
        const problem = err instanceof AiError ? err.message : 'The chat could not be finished'
        console.error(`[lab] chat ${work.id}:`, err)
        if (err instanceof AiError && err.code === 'invalid_key') {
          // Every other chat would fail the same way.
          await db.from('lab_runs').update({ status: 'failed', problem, finished_at: new Date().toISOString() }).eq('id', work.run_id).eq('status', 'running')
          continue
        }
        await db
          .from('lab_chats').update({ problem, claimed_at: new Date(Date.now() - (180 - AGAIN_IN_S) * 1000).toISOString() }).eq('id', work.id).eq('status', 'working')
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  const { error } = await db.rpc('finish_labs')
  if (error) throw error
}
