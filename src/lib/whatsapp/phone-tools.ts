import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

import { decrypt } from '@/lib/whatsapp/encryption'
import { metaApiBase } from '@/lib/whatsapp/meta-version'
import { MetaApiError, throwMetaError } from '@/lib/whatsapp/meta-api'
import { isBusinessScopedUserId } from '@/lib/whatsapp/wa-identity'

/** What the CRM changes on the WhatsApp number itself: who is blocked, the profile, QR codes. */

export async function metaCall(token: string, path: string, method = 'GET', body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${metaApiBase()}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) await throwMetaError(response, `Meta API error: ${response.status}`)
  return response.json()
}

interface BlockResult { failed_users?: { errors?: { code?: number; message?: string }[] }[] }

/** Meta answers 200 for a person it could not block, with the reason inside. */
export async function setBlocked(token: string, phoneId: string, person: string, blocked: boolean): Promise<void> {
  const data = await metaCall(token, `${phoneId}/block_users`, blocked ? 'POST' : 'DELETE', {
    messaging_product: 'whatsapp',
    block_users: [isBusinessScopedUserId(person) ? { user_id: person } : { user: person }],
  })
  const failed = (data.block_users as BlockResult | undefined)?.failed_users?.[0]
  if (failed) throw new MetaApiError(failed.errors?.[0]?.message ?? 'Meta could not change this number', { code: failed.errors?.[0]?.code, httpStatus: 400 })
}

export const PROFILE_LIMITS = { about: 139, description: 512, address: 256, email: 128, website: 256 } as const
export type ProfileText = Record<keyof typeof PROFILE_LIMITS, string>
export interface BusinessProfile extends ProfileText {
  photo: string | null
  /** A second website, kept when the first one is changed. */
  otherSites: string[]
}

export async function getProfile(token: string, phoneId: string): Promise<BusinessProfile> {
  const data = await metaCall(token, `${phoneId}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites`)
  const p = ((data.data as Record<string, unknown>[] | undefined)?.[0] ?? {}) as Record<string, string | undefined> & { websites?: string[] }
  const [website = '', ...otherSites] = (p.websites as string[] | undefined) ?? []
  return {
    about: p.about ?? '',
    description: p.description ?? '',
    address: p.address ?? '',
    email: p.email ?? '',
    website,
    otherSites,
    photo: p.profile_picture_url ?? null,
  }
}

export async function saveProfile(
  token: string,
  phoneId: string,
  { website, ...text }: Partial<ProfileText>,
  otherSites: string[],
  photoHandle?: string,
): Promise<void> {
  await metaCall(token, `${phoneId}/whatsapp_business_profile`, 'POST', {
    messaging_product: 'whatsapp',
    ...text,
    ...(website !== undefined ? { websites: [website, ...otherSites].filter(Boolean) } : {}),
    ...(photoHandle ? { profile_picture_handle: photoHandle } : {}),
  })
}

export interface NewQr { code: string; link: string; image: string }

/** Makes the code and reads its picture, as SVG text, because Meta does not list pictures. */
export async function createQr(token: string, phoneId: string, message: string): Promise<NewQr> {
  const made = await metaCall(token, `${phoneId}/message_qrdls`, 'POST', { prefilled_message: message, generate_qr_image: 'SVG' })
  const code = String(made.code)
  try {
    const picture = await fetch(String(made.qr_image_url), { signal: AbortSignal.timeout(20_000) })
    const image = await picture.text()
    if (!picture.ok || !/^\s*(<\?xml|<svg)/.test(image) || image.length > 1_000_000) throw new Error('No QR picture from Meta')
    return { code, link: String(made.deep_link_url), image }
  } catch (err) {
    await deleteQr(token, phoneId, code).catch(() => {})
    throw err
  }
}

export async function deleteQr(token: string, phoneId: string, code: string): Promise<void> {
  await metaCall(token, `${phoneId}/message_qrdls/${encodeURIComponent(code)}`, 'DELETE')
}

/** What Meta may change in a marketing message by itself. We want none of it. */
const CREATIVE_FEATURES = [
  'image_brightness_and_contrast', 'image_touchups', 'add_text_overlay', 'image_animation', 'image_background_gen',
  'auto_promotion_tag', 'text_extraction_for_headline', 'text_extraction_for_tap_target', 'product_extensions',
  'text_formatting_optimization',
]

/** True once the terms of the marketing route are accepted in Meta. */
export async function marketingReady(token: string, wabaId: string): Promise<boolean> {
  const data = await metaCall(token, `${wabaId}?fields=marketing_messages_onboarding_status`)
  return data.marketing_messages_onboarding_status === 'ONBOARDED'
}

export async function keepMessagesAsWritten(token: string, wabaId: string): Promise<void> {
  await metaCall(token, wabaId, 'POST', {
    degrees_of_freedom_spec: {
      creative_features_spec: Object.fromEntries(CREATIVE_FEATURES.map((key) => [key, { enroll_status: 'OPT_OUT' }])),
    },
  })
}

export interface WaNumber { token: string; phoneId: string; wabaId: string | null; appId: string | null; marketingRoute: boolean }

/** The account's connected number, or null. */
export async function connectedNumber(db: SupabaseClient, accountId: string): Promise<WaNumber | null> {
  const { data } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token, waba_id, meta_app_id, marketing_route, status')
    .eq('account_id', accountId)
    .maybeSingle()
  if (!data || data.status !== 'connected') return null
  return {
    token: decrypt(data.access_token),
    phoneId: data.phone_number_id,
    wabaId: data.waba_id,
    appId: data.meta_app_id ?? process.env.META_APP_ID ?? null,
    marketingRoute: data.marketing_route,
  }
}

/** Meta's own words where there are some: they say what to correct. */
export function metaRefused(where: string, err: unknown): NextResponse {
  console.error(`[${where}]`, err instanceof Error ? err.message : err)
  const message = err instanceof MetaApiError ? (err.details ?? err.message) : null
  return NextResponse.json({ error: 'meta', message }, { status: 502 })
}
export const notConnected = () => NextResponse.json({ error: 'not_connected' }, { status: 409 })
