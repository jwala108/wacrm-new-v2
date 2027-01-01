import { NextResponse } from 'next/server'

import { ForbiddenError, requireRole, toErrorResponse, type AccountContext } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { StoreError } from './errors'
import type { StoreOrder } from './types'

const t = getT('Api')

export function storeErrorResponse(err: unknown): NextResponse {
  if (err instanceof StoreError) {
    const text = t(`store.errors.${err.code}`)
    return NextResponse.json({ error: err.detail && err.code === 'not_sent' ? `${text} ${err.detail}` : text, code: err.code }, { status: 409 })
  }
  if (err instanceof MetaApiError) return NextResponse.json({ error: `${t('store.errors.not_sent')} ${err.details ?? err.message}` }, { status: 502 })
  return toErrorResponse(err)
}

export const badRequest = () => NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
export const notFound = () => NextResponse.json({ error: t('store.notFound') }, { status: 404 })

/** The role, the limit and the errors of every Store route in one place. */
export async function storeRoute(min: AccountRole, work: (ctx: AccountContext) => Promise<NextResponse | Response>, kind: 'read' | 'write' = 'write') {
  try {
    const ctx = await requireRole(min)
    const limit = await checkRateLimit(`store-${kind}:${ctx.userId}`, kind === 'read' ? RATE_LIMITS.adminRead : RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    return await work(ctx)
  } catch (err) {
    return storeErrorResponse(err)
  }
}

/** For parts of Store with a switch of their own, on an address that middleware.ts only knows as Store. */
export async function notBlocked(ctx: AccountContext, feature: 'store_payments' | 'store_documents'): Promise<void> {
  const { data, error } = await ctx.supabase.rpc('i_am_blocked', { p_feature: feature })
  if (error) throw new Error(error.message)
  if (data) throw new ForbiddenError()
}

export const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)
export const isWhole = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max

/** Read as the person, so an order of a lead they may not see is not there. */
export async function visibleOrder(ctx: AccountContext, id: string): Promise<StoreOrder | null> {
  if (!isId(id)) return null
  const { data, error } = await ctx.supabase.from('store_orders').select('*').eq('id', id).eq('account_id', ctx.accountId).maybeSingle()
  if (error) throw new Error(error.message)
  return data as StoreOrder | null
}

export async function visibleLead(ctx: AccountContext, contactId: unknown): Promise<boolean> {
  if (!isId(contactId)) return false
  const { data, error } = await ctx.supabase.from('contacts').select('id').eq('id', contactId).eq('account_id', ctx.accountId).maybeSingle()
  if (error) throw new Error(error.message)
  return Boolean(data)
}

/** Files are for the owner, the admins and whoever the lead belongs to. */
export async function mayOpenFiles(ctx: AccountContext, contactId: string | null): Promise<boolean> {
  if (ctx.role === 'owner' || ctx.role === 'admin') return true
  if (ctx.role !== 'agent' || !contactId) return false
  const { data, error } = await ctx.supabase.rpc('is_my_lead', { p_contact_id: contactId })
  if (error) throw new Error(error.message)
  return data === true
}
