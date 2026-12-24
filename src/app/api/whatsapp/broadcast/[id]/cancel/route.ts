import { NextResponse } from 'next/server'

import { requirePermission, toErrorResponse } from '@/lib/auth/account'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST — call off a scheduled broadcast, or stop one that is going out.
 * The runner looks at the status before every batch.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requirePermission('campaigns')
    const { id } = await params
    const { data, error } = await supabase
      .from('broadcasts')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('server_delivery', true)
      .in('status', ['scheduled', 'sending'])
      .select('id')
    if (error) throw error
    if (!data || data.length === 0) {
      return NextResponse.json({ error: t('broadcast.nothingToCancel') }, { status: 409 })
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
