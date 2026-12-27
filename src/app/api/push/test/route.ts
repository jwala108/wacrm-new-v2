import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getT } from '@/lib/i18n/translate'
import { sendPush } from '@/lib/push/send'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** A trial alert to the signed-in person's own devices. */
export async function POST() {
  try {
    const { userId } = await getCurrentAccount()
    const limit = await checkRateLimit(`push-test:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)
    const t = getT('Settings.pushNotifications')
    const sent = await sendPush(supabaseAdmin(), [userId], null, {
      title: t('testTitle'),
      body: t('testBody'),
      url: '/settings?tab=account&view=notifications',
      tag: 'test',
    })
    return NextResponse.json({ sent })
  } catch (err) {
    return toErrorResponse(err)
  }
}
