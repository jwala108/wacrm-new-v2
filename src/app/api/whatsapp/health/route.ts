import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { accountPhoneHealth } from '@/lib/whatsapp/account-health'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const { accountId, userId } = await getCurrentAccount()

    const limit = await checkRateLimit(`whatsapp-health:${userId}`, RATE_LIMITS.whatsappHealth)
    if (!limit.success) return rateLimitResponse(limit)

    return NextResponse.json(await accountPhoneHealth(supabaseAdmin(), accountId), {
      headers: { 'Cache-Control': 'private, max-age=300' },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
