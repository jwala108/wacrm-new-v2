import { blockedAccountIds } from '@/lib/admin/account-blocked'
import type { Automation, TimeBasedTriggerConfig } from '@/types'
import { supabaseAdmin } from './admin-client'
import { runAutomation, runAutomationsForTrigger } from './engine'
import { isTimeBasedConfig, nextRunAt } from './schedule'

/** Runs side by side, below what WhatsApp accepts per second. */
const BATCH_SIZE = 5

/** Stop before the host's 300 s; the timer calls again within a minute. */
const RUN_BUDGET_MS = 200_000

/** A run missed by more than this (server down, account blocked) is left out. */
const MAX_LATE_MS = 60 * 60 * 1000

/** Queue the contacts of every time_based automation whose time has come. */
export async function queueTimeBasedRuns(now: Date = new Date()): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('automations')
    .select('*')
    .eq('is_active', true)
    .eq('trigger_type', 'time_based')
    .lte('next_run_at', now.toISOString())
    .limit(100)
  if (error) {
    console.error('[automations] due schedule lookup failed:', error.message)
    return 0
  }
  const due = (data ?? []) as (Automation & { next_run_at: string })[]
  const blocked = await blockedAccountIds(
    db,
    due.map((a) => a.account_id),
  )

  let queued = 0
  for (const automation of due) {
    const config = automation.trigger_config as TimeBasedTriggerConfig
    const next = isTimeBasedConfig(config) ? nextRunAt(config, now) : null
    // Moving the time on is also the claim: one caller wins it.
    const { data: claimed } = await db
      .from('automations')
      .update({ next_run_at: next?.toISOString() ?? null })
      .eq('id', automation.id)
      .eq('next_run_at', automation.next_run_at)
      .select('id')
    if (!claimed?.length || !next || blocked.has(automation.account_id)) continue
    if (now.getTime() - new Date(automation.next_run_at).getTime() > MAX_LATE_MS) continue

    const { data: count, error: queueError } = await db.rpc('queue_time_based_run', {
      p_automation_id: automation.id,
      p_tag_id: config.audience === 'tag' ? config.audience_id : null,
      p_stage_id: config.audience === 'stage' ? config.audience_id : null,
    })
    if (queueError) console.error('[automations] queue failed:', queueError.message)
    else queued += Number(count ?? 0)
  }
  return queued
}

interface AutomationEvent {
  id: string
  account_id: string
  trigger_type: 'conversation_assigned' | 'time_based' | 'form_lead'
  automation_id: string | null
  contact_id: string
  conversation_id: string | null
  agent_id: string | null
}

async function runEvent(event: AutomationEvent): Promise<void> {
  const input = {
    accountId: event.account_id,
    triggerType: event.trigger_type,
    contactId: event.contact_id,
    context: {
      ...(event.conversation_id ? { conversation_id: event.conversation_id } : {}),
      ...(event.agent_id ? { agent_id: event.agent_id } : {}),
    },
  }
  if (event.automation_id) await runAutomation(event.automation_id, input)
  else await runAutomationsForTrigger(input)
}

/** Work through the waiting events until none are left or time is up. */
export async function runAutomationEvents(budgetMs = RUN_BUDGET_MS): Promise<number> {
  const db = supabaseAdmin()
  const deadline = Date.now() + budgetMs
  let done = 0
  while (Date.now() < deadline) {
    const { data, error } = await db.rpc('claim_automation_events', { p_limit: BATCH_SIZE })
    if (error) {
      console.error('[automations] claiming events failed:', error.message)
      break
    }
    const events = (data ?? []) as AutomationEvent[]
    if (events.length === 0) break
    await Promise.all(
      events.map((event) =>
        runEvent(event).catch((err) => console.error('[automations] event failed:', event.id, err)),
      ),
    )
    await db
      .from('automation_events')
      .delete()
      .in(
        'id',
        events.map((e) => e.id),
      )
    done += events.length
  }
  return done
}
