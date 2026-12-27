import { NextResponse } from 'next/server'

import { requirePermission, toErrorResponse } from '@/lib/auth/account'
import { fillBlanks, templateProblem, type DripMessage } from '@/lib/drip/message'
import { writtenDate } from '@/lib/drip/runner'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { MetaApiError, sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'

const t = getT('Drip.test')

/** Sends the campaign's messages to one number, now. Nothing is stored. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requirePermission('campaigns')
    const limit = await checkRateLimit(`send:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { campaign_id, phone } = (await request.json()) as { campaign_id?: string; phone?: string }
    const to = String(phone ?? '').replace(/\D/g, '')
    if (!/^\d{8,15}$/.test(to)) return NextResponse.json({ error: t('badPhone') }, { status: 400 })

    const [{ data: campaign }, { data: config }, { data: profile }] = await Promise.all([
      supabase
        .from('drip_campaigns')
        .select('steps, timezone')
        .eq('id', campaign_id)
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase
        .from('whatsapp_config')
        .select('phone_number_id, access_token, marketing_route')
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase.from('profiles').select('full_name, email').eq('user_id', userId).maybeSingle(),
    ])
    const steps = (campaign?.steps ?? []) as { message: DripMessage | null }[]
    const messages = steps.flatMap((s) => (s.message ? [s.message] : []))
    if (messages.length === 0) return NextResponse.json({ error: t('noMessage') }, { status: 400 })
    if (!config) return NextResponse.json({ error: t('notConnected') }, { status: 400 })

    for (const message of messages) {
      const { row } = await resolveTemplateRow(supabase, accountId, message.template, message.language)
      if (!row || templateProblem(row)) {
        return NextResponse.json({ error: t('badTemplate', { name: message.template }) }, { status: 400 })
      }
      const { params } = fillBlanks(row.body_text, message, {
        contact: { name: profile?.full_name, phone: to, email: profile?.email, company: undefined },
        followUpDate: writtenDate(new Date().toISOString(), message.language, campaign!.timezone),
      })
      await sendTemplateMessage({
        phoneNumberId: config.phone_number_id,
        accessToken: decrypt(config.access_token),
        to,
        accountId,
        templateName: message.template,
        language: message.language,
        template: row,
        params: params.map((value) => value || '…'),
        marketingRoute: config.marketing_route,
      })
    }
    return NextResponse.json({ sent: messages.length })
  } catch (err) {
    if (err instanceof MetaApiError) {
      return NextResponse.json({ error: err.details ?? err.message }, { status: 502 })
    }
    return toErrorResponse(err)
  }
}
