import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import {
  claimPendingExecution,
  expireAwaitingReplies,
  requeueStalledExecutions,
  resumePendingExecution,
} from '@/lib/automations/engine'
import type { AutomationContext } from '@/lib/automations/engine'
import { blockedAccountIds } from '@/lib/admin/account-blocked'

const BATCH_SIZE = 50
const BLOCKED_RELOAD_ROUNDS = 3

/**
 * Drain due `automation_pending_executions` rows. Meant to be hit
 * on a schedule (Vercel Cron / external pinger) — requires a shared
 * secret via the `x-cron-secret` header to match
 * `AUTOMATION_CRON_SECRET`.
 *
 * The claim step (status = 'running') serves as a simple lock so
 * overlapping invocations don't double-process rows. Best-effort
 * only; expensive SELECT ... FOR UPDATE is avoided in favor of a
 * two-step UPDATE-by-id.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Close out wait_for_reply runs whose 24h reply window lapsed. The
  // webhook already refuses to resume them; this just settles their
  // status and explains the outcome on the log.
  const expired = await expireAwaitingReplies()
  const requeued = await requeueStalledExecutions()

  const admin = supabaseAdmin()
  const now = new Date().toISOString()
  const loadDue = (exclude: Set<string>) => {
    let query = admin
      .from('automation_pending_executions')
      .select('*')
      .eq('status', 'pending')
      .lte('run_at', now)
    if (exclude.size > 0) {
      query = query.not('account_id', 'in', `(${[...exclude].join(',')})`)
    }
    return query.order('run_at', { ascending: true }).limit(BATCH_SIZE)
  }

  // A blocked account's executions are skipped and stay pending (they
  // resume if it is unblocked). They are also excluded from the query and
  // the batch reloaded: left in, a full batch of them at the head of the
  // queue would starve every other account's executions.
  const blocked = new Set<string>()
  let due: Record<string, unknown>[] = []
  for (let round = 0; round < BLOCKED_RELOAD_ROUNDS; round++) {
    const { data, error } = await loadDue(blocked)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    due = data ?? []
    const found = await blockedAccountIds(admin, due.map((r) => r.account_id as string))
    if (found.size === 0) break
    for (const id of found) blocked.add(id)
  }
  due = due.filter((r) => !blocked.has(r.account_id as string))
  if (due.length === 0) return NextResponse.json({ processed: 0, expired, requeued })

  let processed = 0
  for (const row of due) {
    if (!(await claimPendingExecution(row.id as string))) continue

    await resumePendingExecution({
      id: row.id as string,
      automation_id: row.automation_id as string,
      // account_id is NOT NULL on automation_pending_executions
      // post-017; the engine uses it for tenant-scoped lookups.
      account_id: row.account_id as string,
      user_id: row.user_id as string,
      contact_id: (row.contact_id as string | null) ?? null,
      log_id: (row.log_id as string | null) ?? null,
      parent_step_id: (row.parent_step_id as string | null) ?? null,
      branch: (row.branch as 'yes' | 'no' | null) ?? null,
      next_step_position: row.next_step_position as number,
      parked_step_id: (row.parked_step_id as string | null) ?? null,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++
  }

  return NextResponse.json({ processed, expired, requeued })
}
