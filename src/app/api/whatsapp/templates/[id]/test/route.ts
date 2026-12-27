import { NextResponse } from 'next/server'

import { toErrorResponse } from '@/lib/auth/account'
import { templateProblem } from '@/lib/drip/message'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { decrypt } from '@/lib/whatsapp/encryption'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { blankKind } from '@/lib/whatsapp/template-blanks'
import { metaFailure, requireTemplateAdmin } from '@/lib/whatsapp/template-route-helpers'
import { extractTemplateVariables } from '@/lib/whatsapp/template-validators'
import type { MessageTemplate } from '@/types'

const t = getT('Settings.templates.test')

/** Sends an approved template to one number, now. Nothing is stored. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireTemplateAdmin()
    if (!auth.ok) return auth.response
    const { supabase, accountId, userId } = auth.ctx

    const { phone } = (await request.json().catch(() => ({}))) as { phone?: string }
    const to = String(phone ?? '').replace(/\D/g, '')
    if (!/^\d{8,15}$/.test(to)) return NextResponse.json({ error: t('badPhone') }, { status: 400 })

    const { id } = await params
    const [{ data: template }, { data: config }, { data: profile }] = await Promise.all([
      supabase.from('message_templates').select('*').eq('id', id).eq('account_id', accountId).maybeSingle<MessageTemplate>(),
      supabaseAdmin()
        .from('whatsapp_config')
        .select('phone_number_id, access_token, marketing_route')
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase.from('profiles').select('full_name').eq('user_id', userId).maybeSingle(),
    ])
    if (!template || templateProblem(template)) {
      return NextResponse.json({ error: t('cannotSend') }, { status: 400 })
    }
    if (!config) return NextResponse.json({ error: t('notConnected') }, { status: 400 })

    const examples = template.sample_values?.body ?? []
    const values = extractTemplateVariables(template.body_text).map(
      (key, i) => (blankKind(template, key) === 'name' && profile?.full_name?.trim()) || examples[i] || '…',
    )
    try {
      await sendTemplateMessage({
        phoneNumberId: config.phone_number_id,
        accessToken: decrypt(config.access_token),
        to,
        accountId,
        templateName: template.name,
        language: template.language ?? 'en_US',
        template,
        params: values,
        marketingRoute: config.marketing_route,
      })
    } catch (err) {
      return NextResponse.json({ error: metaFailure(err, t('failed')) }, { status: 502 })
    }
    return NextResponse.json({ sent: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
