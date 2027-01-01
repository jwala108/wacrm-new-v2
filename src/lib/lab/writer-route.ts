import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

import { AiError, type ProviderConfig } from '@/lib/ai/types'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { stoppedByLimit, unpaidFor } from '@/lib/billing/stopped'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { judgeConfig } from './run'
import { MAX_OWN } from './types'
import { CustomerError } from './write'

const t = getT('Api')

/** A route in which the AI writes customers: the checks before it and what can go wrong. Null: nothing found. */
export async function writerRoute(write: (db: SupabaseClient, asPerson: SupabaseClient, accountId: string, config: ProviderConfig) => Promise<object | null>) {
  try {
    const { accountId, userId, supabase } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-lab-write:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    if ((await stoppedByLimit(db, 'ai', [accountId])).size) return NextResponse.json({ error: t('ai.lab.errors.stopped') }, { status: 400 })
    const config = await judgeConfig(db, accountId)
    if (!config) return NextResponse.json({ error: t('ai.lab.errors.no_model') }, { status: 400 })
    if (await unpaidFor(db, accountId, [config])) return NextResponse.json({ error: t('ai.lab.errors.stopped') }, { status: 400 })
    const done = await write(db, supabase, accountId, config)
    return done ? NextResponse.json(done) : NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  } catch (err) {
    if (err instanceof CustomerError) return NextResponse.json({ error: t(`ai.lab.${err.code}`, { max: MAX_OWN }) }, { status: 400 })
    if (err instanceof AiError) return NextResponse.json({ error: err.message }, { status: 502 })
    if (err instanceof Error && err.message === 'nothing written') return NextResponse.json({ error: t('ai.lab.notWritten') }, { status: 502 })
    return toErrorResponse(err)
  }
}
