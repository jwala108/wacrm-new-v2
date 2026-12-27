// AI calling as the platform runs it (platform admin only): the one place that
// says who makes the voice.
// GET → PlatformCalling
// PUT { orgId, workspaceId, apiKey?, atOnce } → 200: the connection

import { NextResponse } from 'next/server'

import { authorizePlatform } from '@/lib/admin/clients'
import { toErrorResponse } from '@/lib/auth/account'
import { PROVIDERS, type ProviderName } from '@/lib/calling/provider'
import { balancesOf, callTotals, EMPTY, type Balance } from '@/lib/calling/server'
import { getT } from '@/lib/i18n/translate'
import { encrypt } from '@/lib/whatsapp/encryption'

/** shortcut: the only one so far, a choice in the form once there are two. */
const PROVIDER: ProviderName = 'sarvam'

export interface PlatformModel {
  id: string; name: string; about: string; agent_id: string; agent_version: number; cost: number; price: number
  max_minutes: number; permitted: boolean; is_on: boolean; has_sample: boolean
}

export interface PlatformCalling {
  provider: string
  agentText: string
  connection: { orgId: string; workspaceId: string; atOnce: number } | null
  models: PlatformModel[]
  numbers: { phone: string; connection_id: string; agency_id: string | null; account_id: string | null }[]
  agencies: ({ id: string; name: string; isOurs: boolean; minutes: number; cost: number; earned: number } & Balance)[]
  /** The last calls that did not start or never told how they ended. */
  problems: { id: string; at: string; model: string; reason: string | null }[]
}

export async function GET() {
  try {
    const auth = await authorizePlatform(true)
    if (auth instanceof Response) return auth
    const { db } = auth
    const [connection, models, numbers, agencies, totals, problems, admins] = await Promise.all([
      db.from('call_connections').select('org_id, workspace_id, at_once').eq('provider', PROVIDER).maybeSingle(),
      db.from('call_models').select('id, name, about, agent_id, agent_version, cost, price, max_minutes, permitted, is_on, has_sample').order('created_at'),
      db.from('call_numbers').select('phone, connection_id, agency_id, account_id').order('phone'),
      db.from('agencies').select('id, name, owner:agency_members(user_id)').eq('agency_members.role', 'owner').order('created_at'),
      callTotals(db, null),
      db.from('ai_calls').select('id, created_at, model_name, failure').in('status', ['failed', 'lost']).order('created_at', { ascending: false }).limit(5),
      db.from('platform_admins').select('user_id'),
    ])
    const failed = connection.error ?? models.error ?? numbers.error ?? agencies.error ?? problems.error ?? admins.error
    if (failed) throw failed
    const balances = await balancesOf(db, [], agencies.data!.map((a) => a.id))
    const ours = new Set(admins.data!.map((x) => x.user_id))
    return NextResponse.json({
      provider: PROVIDERS[PROVIDER].label,
      agentText: PROVIDERS[PROVIDER].agentText,
      connection: connection.data && { orgId: connection.data.org_id, workspaceId: connection.data.workspace_id, atOnce: connection.data.at_once },
      models: models.data as PlatformModel[],
      numbers: numbers.data!,
      agencies: agencies.data!.map((a) => {
        const isOurs = a.owner.some((o) => ours.has(o.user_id))
        const mine = totals.filter((x) => x.agency_id === a.id)
        const sum = (key: 'minutes' | 'cost' | 'charge' | 'agency_charge') => mine.reduce((n, x) => n + x[key], 0)
        return { id: a.id, name: a.name, isOurs, ...(balances.get(a.id) ?? EMPTY), minutes: sum('minutes'), cost: sum('cost'), earned: sum(isOurs ? 'charge' : 'agency_charge') }
      }),
      problems: problems.data!.map((c) => ({ id: c.id, at: c.created_at, model: c.model_name, reason: c.failure })),
    } satisfies PlatformCalling)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await authorizePlatform()
    if (auth instanceof Response) return auth
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const [orgId, workspaceId, apiKey] = ['orgId', 'workspaceId', 'apiKey'].map((key) => (typeof body[key] === 'string' ? (body[key] as string).trim() : ''))
    if (!orgId || !workspaceId || !Number.isInteger(body.atOnce) || (body.atOnce as number) < 1 || (body.atOnce as number) > 1000) {
      return NextResponse.json({ error: getT('Api')('common.invalidRequestBody') }, { status: 400 })
    }
    const values = { org_id: orgId, workspace_id: workspaceId, at_once: body.atOnce as number }
    const table = auth.db.from('call_connections')
    // Without a new key the old one stays.
    const { data, error } = apiKey
      ? await table.upsert({ provider: PROVIDER, ...values, api_key: encrypt(apiKey) }).select('provider')
      : await table.update(values).eq('provider', PROVIDER).select('provider')
    if (error) throw error
    if (!data.length) return NextResponse.json({ error: getT('Api.calling')('keyNeeded') }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
