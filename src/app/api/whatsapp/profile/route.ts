import { NextResponse } from 'next/server'

import { logTeam } from '@/lib/account/log-team'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { uploadResumableMedia, verifyPhoneNumber } from '@/lib/whatsapp/meta-api'
import {
  PROFILE_LIMITS, connectedNumber, getProfile, metaRefused, notConnected, saveProfile, type ProfileText,
} from '@/lib/whatsapp/phone-tools'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const MAX_PHOTO = 5 * 1024 * 1024

/** The profile customers see, as Meta has it now. */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const number = await connectedNumber(supabaseAdmin(), accountId)
    if (!number) return notConnected()
    try {
      const [profile, phone] = await Promise.all([
        getProfile(number.token, number.phoneId),
        verifyPhoneNumber({ phoneNumberId: number.phoneId, accessToken: number.token }),
      ])
      return NextResponse.json({ profile, name: phone.verified_name ?? null, phone: phone.display_phone_number })
    } catch (err) {
      return metaRefused('whatsapp/profile', err)
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Only the fields that were changed are sent, so nothing else in Meta is touched. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const form = await request.formData().catch(() => null)
    const bad = (error: string) => NextResponse.json({ error }, { status: 400 })
    if (!form) return bad('bad_request')

    const text: Partial<ProfileText> = {}
    for (const [key, max] of Object.entries(PROFILE_LIMITS)) {
      const value = form.get(key)
      if (typeof value !== 'string') continue
      if (value.trim().length > max) return bad('bad_request')
      text[key as keyof ProfileText] = value.trim()
    }
    if (text.about === '') return bad('about')
    if (text.website && !/^https?:\/\/\S+\.\S+$/.test(text.website)) return bad('website')
    const photo = form.get('photo')
    if (photo instanceof File && (!['image/jpeg', 'image/png'].includes(photo.type) || photo.size > MAX_PHOTO)) return bad('photo')
    if (!(photo instanceof File) && !Object.keys(text).length) return bad('bad_request')

    const number = await connectedNumber(supabaseAdmin(), accountId)
    if (!number) return notConnected()
    if (photo instanceof File && !number.appId) return bad('app_id')
    try {
      const handle = photo instanceof File
        ? (await uploadResumableMedia({
            appId: number.appId!,
            accessToken: number.token,
            fileName: photo.type === 'image/png' ? 'profile.png' : 'profile.jpg',
            mimeType: photo.type,
            bytes: new Uint8Array(await photo.arrayBuffer()),
          })).handle
        : undefined
      const { otherSites } = text.website === undefined ? { otherSites: [] } : await getProfile(number.token, number.phoneId)
      await saveProfile(number.token, number.phoneId, text, otherSites, handle)
      await logTeam(accountId, userId, 'Data', 'wa_profile')
      return NextResponse.json({ profile: await getProfile(number.token, number.phoneId) })
    } catch (err) {
      return metaRefused('whatsapp/profile', err)
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
