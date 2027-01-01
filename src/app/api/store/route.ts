// Store: its settings and its start.
// GET → StoreState
// POST { kind, rules: true } → StoreState (owner and admins)
// PATCH { …settings } → StoreState (owner and admins)
// PUT { kind, steps } → StoreState (owner and admins)
import { NextResponse } from 'next/server'

import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { badRequest, notBlocked, storeRoute } from '@/lib/store/api'
import { StoreError } from '@/lib/store/errors'
import { appUrl } from '@/lib/store/links'
import { configurationStatus } from '@/lib/store/meta'
import { isStoreKind, readSettings, readSteps } from '@/lib/store/settings'
import { storeState } from '@/lib/store/state'
import { decrypt } from '@/lib/whatsapp/encryption'

const answer = async (accountId: string, manages: boolean) => {
  const db = supabaseAdmin()
  return NextResponse.json(await storeState(db, accountId, manages ? await appUrl(db).catch(() => '') : '', manages))
}

export const GET = () => storeRoute('viewer', (ctx) => answer(ctx.accountId, hasMinRole(ctx.role, 'admin')), 'read')

export const POST = (request: Request) =>
  storeRoute('admin', async (ctx) => {
    const body = await request.json().catch(() => null)
    if (!isStoreKind(body?.kind) || body.rules !== true) return badRequest()
    const db = supabaseAdmin()
    const { error } = await db.rpc('start_store', { p_account: ctx.accountId, p_kind: body.kind, p_user: ctx.userId })
    if (error) throw new Error(error.message)
    const { data } = await db.from('store_settings').select('is_on').eq('account_id', ctx.accountId).single()
    // keep_feature_off() switched it off again at once.
    if (!data?.is_on) throw new StoreError('store_off')
    return answer(ctx.accountId, true)
  })

export const PATCH = (request: Request) =>
  storeRoute('admin', async (ctx) => {
    const settings = readSettings(await request.json().catch(() => null))
    if (!settings || Object.keys(settings).length === 0) return badRequest()
    if (['payment_on', 'configuration', 'pay_days', 'seller'].some((key) => key in settings)) await notBlocked(ctx, 'store_payments')
    if (['documents_on', 'document_days', 'delete_after_days'].some((key) => key in settings)) await notBlocked(ctx, 'store_documents')
    const db = supabaseAdmin()
    if (settings.kind) {
      // The steps of a kind that is new here.
      const { error } = await db.rpc('start_store', { p_account: ctx.accountId, p_kind: settings.kind, p_user: ctx.userId })
      if (error) throw new Error(error.message)
    }
    const { data: now, error } = await db.from('store_settings').update(settings).eq('account_id', ctx.accountId).select('configuration, payment_on').maybeSingle()
    if (error) throw new Error(error.message)
    if ('configuration' in settings || settings.payment_on) {
      // Meta knows whether bills with this name can be paid; asked again each time it is saved.
      const { data: config } = now?.configuration && now.payment_on
        ? await db.from('whatsapp_config').select('waba_id, access_token').eq('account_id', ctx.accountId).maybeSingle()
        : { data: null }
      const status = config?.waba_id ? await configurationStatus(config.waba_id, now!.configuration, decrypt(config.access_token)) : null
      await db.from('store_settings').update({ payment_problem: status === null || status === 'Active' ? null : status }).eq('account_id', ctx.accountId)
    }
    return answer(ctx.accountId, true)
  })

export const PUT = (request: Request) =>
  storeRoute('admin', async (ctx) => {
    const body = await request.json().catch(() => null)
    const kind = body?.kind
    const steps = kind === 'service' || kind === 'product' ? readSteps(body.steps, kind) : null
    if (!steps) return badRequest()
    const { error } = await supabaseAdmin().rpc('save_store_steps', { p_account: ctx.accountId, p_kind: kind, p_steps: steps })
    if (error) throw error.message === 'step_in_use' ? new StoreError('step_in_use') : new Error(error.message)
    return answer(ctx.accountId, true)
  })
