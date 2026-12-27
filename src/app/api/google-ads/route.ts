import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { metaToken } from '@/lib/ads/access'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { GoogleError, readKeyFile, sendToGoogle } from '@/lib/capi/google'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { siteBaseUrl } from '@/lib/site-url'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { metaCall } from '@/lib/whatsapp/phone-tools'

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

async function row(accountId: string) {
  const db = supabaseAdmin()
  // Everybody has a key for Google's lead forms from the start.
  await db.from('google_ads_config').upsert({ account_id: accountId }, { onConflict: 'account_id', ignoreDuplicates: true })
  const { data, error } = await db.from('google_ads_config').select('*').eq('account_id', accountId).single()
  if (error) throw new Error(error.message)
  return data
}

const shown = (request: Request, saved: Awaited<ReturnType<typeof row>>, phone: string | null = null) => NextResponse.json({
  connected: Boolean(saved.connected_at),
  customer_id: saved.customer_id,
  login_customer_id: saved.login_customer_id,
  service_email: saved.service_email,
  link: saved.link_slug && `${siteBaseUrl(request)}/w/${saved.link_slug}`,
  link_slug: saved.link_slug,
  link_phone: saved.link_phone ?? phone,
  link_text: saved.link_text,
  leads_url: `${siteBaseUrl(request)}/api/google-ads/leads`,
  leads_key: saved.leads_key,
})

/** The Google Ads connection of the account. The key itself is never shown. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const saved = await row(accountId)
    let phone: string | null = null
    if (!saved.link_phone) {
      const [token, { data }] = await Promise.all([
        metaToken(supabaseAdmin(), accountId),
        supabase.from('whatsapp_config').select('phone_number_id').eq('account_id', accountId).maybeSingle(),
      ])
      if (token && data?.phone_number_id) {
        const number = await metaCall(token, `${data.phone_number_id}?fields=display_phone_number`).catch(() => null)
        phone = String(number?.display_phone_number ?? '').replace(/\D/g, '') || null
      }
    }
    return shown(request, saved, phone)
  } catch (err) {
    return toErrorResponse(err)
  }
}

const customerId = (value: unknown) => {
  const digits = String(value ?? '').replace(/[\s-]/g, '')
  return /^\d{10}$/.test(digits) ? digits : null
}

/**
 * `key_file`: keeps the service account, so that its email can be shown.
 * `connect`: sends Google a test event, and connects when Google takes it.
 * `link_slug`…: the WhatsApp link.
 */
export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const saved = await row(accountId)
    let update: Record<string, unknown>

    if (typeof body.key_file === 'string') {
      const file = body.key_file.length < 20_000 ? readKeyFile(body.key_file) : null
      if (!file) return bad('bad_key_file')
      update = { service_email: file.email, service_key: encrypt(file.key), connected_at: null }
    } else if (body.connect === true) {
      const customer = customerId(body.customer_id)
      const manager = body.login_customer_id ? customerId(body.login_customer_id) : null
      if (!customer || (body.login_customer_id && !manager)) return bad('bad_customer_id')
      if (!saved.service_key || !saved.service_email) return bad('no_key_file')
      const { data: event } = await supabaseAdmin()
        .from('ad_events').select('name').eq('account_id', accountId).eq('platform', 'google')
        .not('name', 'is', null).limit(1).maybeSingle()
      if (!event) return bad('no_conversion_id')
      try {
        await sendToGoogle(
          { customer_id: customer, login_customer_id: manager, service_email: saved.service_email, key: decrypt(saved.service_key) },
          { id: `test-${Date.now()}`, click: null, action: event.name, at: new Date(), value: null, currency: null, contact: { email: 'test@example.com' } },
          true,
        )
      } catch (err) {
        console.error('[google-ads] test failed:', err instanceof Error ? err.message : err)
        return NextResponse.json({ error: 'google_refused', reason: err instanceof GoogleError ? err.message : null }, { status: 502 })
      }
      update = { customer_id: customer, login_customer_id: manager, connected_at: new Date().toISOString() }
      await logTeam(accountId, userId, 'Data', 'google_ads')
    } else {
      const slug = String(body.link_slug ?? '').trim().toLowerCase()
      const phone = String(body.link_phone ?? '').replace(/[\s+()-]/g, '')
      const text = String(body.link_text ?? '').trim()
      if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(slug)) return bad('bad_slug')
      if (!/^\d{6,15}$/.test(phone)) return bad('bad_phone')
      if (text.length > 200) return bad('bad_text')
      update = { link_slug: slug, link_phone: phone, link_text: text || null }
    }

    const { data, error } = await supabaseAdmin()
      .from('google_ads_config').update(update).eq('account_id', accountId).select('*').single()
    if (error?.code === '23505') return bad('slug_taken', 409)
    if (error) throw new Error(error.message)
    return shown(request, data)
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Forgets the key. The link and the lead form keep working. */
export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const { data, error } = await supabaseAdmin()
      .from('google_ads_config')
      .update({ connected_at: null, service_key: null, service_email: null })
      .eq('account_id', accountId).select('*').single()
    if (error) throw new Error(error.message)
    return shown(request, data)
  } catch (err) {
    return toErrorResponse(err)
  }
}
