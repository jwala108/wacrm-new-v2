import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from '@/lib/whatsapp/encryption'
import { getPhoneNumberHealth } from '@/lib/whatsapp/meta-api'
import { parseMessagingLimit, parseQualityRating, type PhoneHealth } from '@/lib/whatsapp/phone-health'

const EMPTY: Omit<PhoneHealth, 'state'> = {
  displayPhoneNumber: null,
  quality: 'UNKNOWN',
  limit: null,
}

/** An account's number as Meta sees it right now. `db` is the service-role client. */
export async function accountPhoneHealth(db: SupabaseClient, accountId: string): Promise<PhoneHealth> {
  const { data: config } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token, status, health_told')
    .eq('account_id', accountId)
    .maybeSingle()

  if (!config || config.status !== 'connected' || !config.phone_number_id) {
    return { state: 'disconnected', ...EMPTY }
  }

  try {
    const info = await getPhoneNumberHealth({
      phoneNumberId: config.phone_number_id,
      accessToken: decrypt(config.access_token),
    })
    return {
      state: config.health_told ? 'stopped' : 'connected',
      displayPhoneNumber: info.display_phone_number ?? null,
      quality: parseQualityRating(info.quality_rating),
      limit: parseMessagingLimit(info.whatsapp_business_manager_messaging_limit),
    }
  } catch (err) {
    console.error('[whatsapp/health] lookup failed:', err instanceof Error ? err.message : err)
    return { state: config.health_told ? 'stopped' : 'unavailable', ...EMPTY }
  }
}
