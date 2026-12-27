// PUT { id?, name, about, agentId, agentVersion, cost, price, maxMinutes, permitted, isOn, sample? } → 200
// A new price holds from the next call on. `sample`: a data: address, null takes it away.

import { NextResponse } from 'next/server'

import { authorizePlatform } from '@/lib/admin/clients'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { readRupees } from '@/lib/calling/calls'
import { PROVIDERS } from '@/lib/calling/provider'
import { getT } from '@/lib/i18n/translate'

export async function PUT(request: Request) {
  try {
    const auth = await authorizePlatform()
    if (auth instanceof Response) return auth
    const bad = (error = getT('Api')('common.invalidRequestBody'), status = 400) => NextResponse.json({ error }, { status })
    const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const words = (key: string) => (typeof b[key] === 'string' ? (b[key] as string).trim() : '')
    const [cost, price] = [readRupees(b.cost, 0, 1000), readRupees(b.price, 0.01, 1000)]
    if ((b.id !== undefined && !isUuid(b.id)) || cost === null || price === null || !Number.isInteger(b.agentVersion) || !Number.isInteger(b.maxMinutes)
        || typeof b.permitted !== 'boolean' || typeof b.isOn !== 'boolean' || !(b.sample === undefined || b.sample === null || typeof b.sample === 'string')) return bad()
    // The name and the line under it are what agencies and clients read.
    if (Object.values(PROVIDERS).some((p) => `${words('name')} ${words('about')}`.toLowerCase().includes(p.label.toLowerCase()))) {
      return bad(getT('Api.calling')('hidesNobody'))
    }
    const values = {
      name: words('name'), about: words('about'), agent_id: words('agentId'), agent_version: b.agentVersion, cost, price,
      max_minutes: b.maxMinutes, permitted: b.permitted, is_on: b.isOn, ...(b.sample !== undefined && { sample: b.sample }),
    }
    const table = auth.db.from('call_models')
    const { error } = b.id ? await table.update(values).eq('id', b.id) : await table.insert(values)
    if (error?.code === '23505') return bad(getT('Api.calling')('nameTaken'), 409)
    if (error?.code === '23514') return bad()
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
