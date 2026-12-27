import { NextResponse } from 'next/server'

import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { visibleLead } from '@/lib/calling/guard'
import { PROVIDERS, type ProviderName } from '@/lib/calling/provider'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { decrypt } from '@/lib/whatsapp/encryption'

/** GET ?call=…: the recording, through us, so that its address shows nobody's name. */
export async function GET(request: Request) {
  const gone = () => NextResponse.json({ error: getT('Api.calling')('noRecording') }, { status: 404 })
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const id = new URL(request.url).searchParams.get('call')
    if (!isUuid(id)) return gone()
    const db = supabaseAdmin()
    const { data: call, error } = await db.from('ai_calls').select('contact_id, provider, agent_id, interaction_id')
      .eq('id', id).eq('account_id', accountId).maybeSingle()
    if (error) throw error
    if (!call?.interaction_id || !(await visibleLead(supabase, call.contact_id))) return gone()
    const { data: link, error: failed } = await db.from('call_connections').select('org_id, workspace_id, api_key').eq('provider', call.provider).single()
    if (failed) throw failed
    const sound = await PROVIDERS[call.provider as ProviderName].recording(
      { orgId: link.org_id, workspaceId: link.workspace_id, apiKey: decrypt(link.api_key), agentId: call.agent_id }, call.interaction_id)
    if (!sound.ok) {
      console.error('[calling recording]', id, sound.status)
      return gone()
    }
    // Only our own headers: theirs would tell who they are.
    return new Response(sound.body, { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, max-age=3600' } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
