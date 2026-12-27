import type { SupabaseClient } from '@supabase/supabase-js'

import { blockedAccountIds } from '@/lib/admin/account-blocked'
import { stoppedByLimit } from '@/lib/billing/stopped'
import {
  BroadcastError,
  deliverToRecipient,
  finalizeBroadcastStatus,
  withoutUnreachable,
} from '@/lib/whatsapp/broadcast-core'
import { DELIVERY_LOCK_STALE_MS } from '@/lib/whatsapp/broadcast-delivery-lease'
import { planBroadcastResume, type ResumePlan } from '@/lib/whatsapp/broadcast-resume'

/** Sent side by side, then a pause: about 8 a second, well under Meta's limit. */
const BATCH_SIZE = 10
const BATCH_PAUSE_MS = 1000

/** A run stops by itself before the host's 300 s; the timer starts the next. */
const RUN_BUDGET_MS = 240_000

const LEASE_MS = 5 * 60_000

const MAX_BROADCASTS_PER_RUN = 5

export interface RunnerOptions {
  budgetMs?: number
  sleep?: (ms: number) => Promise<unknown>
}

const leaseFrom = (now: number) => new Date(now + LEASE_MS).toISOString()

/**
 * Take the broadcast for this run. A run that dies loses it when the
 * lease ends, and the next one carries on where it stopped.
 */
async function takeLease(db: SupabaseClient, broadcastId: string): Promise<string | null> {
  const now = Date.now()
  const lease = leaseFrom(now)
  const staleLock = new Date(now - DELIVERY_LOCK_STALE_MS).toISOString()
  const { data, error } = await db
    .from('broadcasts')
    .update({ delivery_lease_until: lease })
    .eq('id', broadcastId)
    .eq('status', 'sending')
    .eq('server_delivery', true)
    .or(
      `and(or(delivery_locked_at.is.null,delivery_locked_at.lt.${staleLock}),or(delivery_lease_until.is.null,delivery_lease_until.lt.${new Date(now).toISOString()}))`,
    )
    .select('id')
  if (error) {
    console.error('[broadcast-runner] lease failed:', error.message)
    return null
  }
  return data && data.length > 0 ? lease : null
}

/** False once the broadcast was cancelled or another run took it over. */
async function renewLease(
  db: SupabaseClient,
  broadcastId: string,
  held: string,
): Promise<string | null> {
  const lease = leaseFrom(Date.now())
  const { data } = await db
    .from('broadcasts')
    .update({ delivery_lease_until: lease })
    .eq('id', broadcastId)
    .eq('status', 'sending')
    .eq('delivery_lease_until', held)
    .select('id')
  return data && data.length > 0 ? lease : null
}

async function failRest(db: SupabaseClient, broadcastId: string, reason: string) {
  await db
    .from('broadcast_recipients')
    .update({ status: 'failed', error_message: reason })
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending')
}

/** Send one broadcast until it is done, cancelled, or the time is up. */
export async function runBroadcast(
  db: SupabaseClient,
  accountId: string,
  broadcastId: string,
  options: RunnerOptions = {},
): Promise<void> {
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const deadline = Date.now() + (options.budgetMs ?? RUN_BUDGET_MS)
  let lease = await takeLease(db, broadcastId)
  if (!lease) return

  try {
    while (Date.now() < deadline) {
      let pass: ResumePlan
      try {
        pass = await planBroadcastResume(db, accountId, broadcastId, 'pending')
      } catch (err) {
        if (!(err instanceof BroadcastError)) throw err
        // 'internal' is the database not answering: the next run retries.
        if (err.code === 'internal') return
        // WhatsApp disconnected, template broken: nobody can be reached.
        if (err.code !== 'nothing_to_resume') await failRest(db, broadcastId, err.message)
        await finalizeBroadcastStatus(db, broadcastId)
        return
      }

      const { plan } = pass
      for (let i = 0; i < plan.planned.length; i += BATCH_SIZE) {
        if (Date.now() >= deadline) return
        lease = await renewLease(db, broadcastId, lease)
        if (!lease) return
        const batch = await withoutUnreachable(db, plan.planned.slice(i, i + BATCH_SIZE))
        await Promise.all(batch.map((recipient) => deliverToRecipient(db, plan, recipient)))
        if (batch.length > 0) await sleep(BATCH_PAUSE_MS)
      }
    }
  } catch (err) {
    console.error('[broadcast-runner] run failed:', err instanceof Error ? err.message : err)
  } finally {
    if (lease) {
      await db
        .from('broadcasts')
        .update({ delivery_lease_until: null })
        .eq('id', broadcastId)
        .eq('delivery_lease_until', lease)
    }
  }
}

/**
 * Start the broadcasts whose time has come and carry on with the ones a
 * run left unfinished. Called by the timer.
 */
export async function runDueBroadcasts(db: SupabaseClient): Promise<number> {
  const now = new Date().toISOString()
  const { data: scheduled } = await db
    .from('broadcasts')
    .select('id, account_id')
    .eq('status', 'scheduled')
    .eq('server_delivery', true)
    .lte('scheduled_at', now)
    .order('scheduled_at')
    .limit(100)
  const { data: unfinished } = await db
    .from('broadcasts')
    .select('id, account_id')
    .eq('status', 'sending')
    .eq('server_delivery', true)
    .or(`delivery_lease_until.is.null,delivery_lease_until.lt.${now}`)
    .order('updated_at')
    .limit(100)

  const accounts = [...(scheduled ?? []), ...(unfinished ?? [])].map((b) => b.account_id as string)
  const [blocked, stopped] = await Promise.all([blockedAccountIds(db, accounts), stoppedByLimit(db, 'whatsapp', accounts)])
  const open = (b: { account_id: string }) => !blocked.has(b.account_id) && !stopped.has(b.account_id)

  const due = (scheduled ?? []).filter(open)
  if (due.length > 0) {
    await db
      .from('broadcasts')
      .update({ status: 'sending', updated_at: now })
      .in(
        'id',
        due.map((b) => b.id),
      )
      // Cancelled or moved to a later time in the meantime.
      .eq('status', 'scheduled')
      .lte('scheduled_at', now)
  }

  const toRun = [...due, ...(unfinished ?? []).filter(open)].slice(0, MAX_BROADCASTS_PER_RUN)
  await Promise.all(toRun.map((b) => runBroadcast(db, b.account_id, b.id)))
  return toRun.length
}
