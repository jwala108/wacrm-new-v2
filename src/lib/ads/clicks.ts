import type { SupabaseClient } from '@supabase/supabase-js'

import { dispatchFirstStage } from '@/lib/capi/dispatch'
import { parseReferral, referralReceivedAt, type ContactReferralSource } from '@/lib/contacts/referral-source'
import { mirrorInboundMedia } from '@/lib/whatsapp/mirror-inbound-media'

/** What the link for Google ads writes into the visitor's message, see /w/[slug]. */
export const refText = (code: string) => `(Ref: ${code})`
const REF = /\(Ref: ([A-Z0-9]{6})\)/i

/**
 * Keeps what a WhatsApp message says about the ad behind it, and reports the
 * lead's first stage. Never throws: the message itself is in already.
 */
export async function noteAdOfMessage(
  db: SupabaseClient,
  message: { id: string; timestamp: unknown; text: string | null; referral: unknown },
  lead: { accountId: string; contactId: string; isNew: boolean; mayReport: boolean },
): Promise<void> {
  try {
    const referral = parseReferral(message.referral)
    const isAd = referral?.source_type === 'ad' || Boolean(referral?.ctwa_clid)
    let clicked = Boolean(referral?.ctwa_clid)
    if (referral && isAd) {
      const { error } = await db.from('ad_clicks').upsert({
        account_id: lead.accountId, contact_id: lead.contactId, message_id: message.id,
        clicked_at: referralReceivedAt(message.timestamp), referral, first_text: message.text?.slice(0, 500) ?? null,
      }, { onConflict: 'contact_id,message_id', ignoreDuplicates: true })
      if (error) throw new Error(error.message)
    }
    const code = REF.exec(message.text ?? '')?.[1]
    if (code) {
      const { data, error } = await db.rpc('use_link_click', { p_contact_id: lead.contactId, p_code: code, p_new: lead.isNew })
      if (error) throw new Error(error.message)
      clicked ||= data === true
    }
    if (lead.isNew && !isAd && !clicked) {
      const { error } = await db.rpc('mark_maybe_ad', { p_contact_id: lead.contactId })
      if (error) throw new Error(error.message)
    }
    if (clicked && lead.mayReport) await dispatchFirstStage(db, lead.accountId, lead.contactId)
  } catch (err) {
    console.error('[ad-click]', err instanceof Error ? err.message : err)
  }
}

/** Only pictures that Meta itself serves are fetched. */
export function isMetaPicture(link: string | undefined): link is string {
  try {
    const url = new URL(link ?? '')
    return url.protocol === 'https:' && /(^|\.)(fbcdn\.net|cdninstagram\.com|fbsbx\.com|whatsapp\.net)$/.test(url.hostname)
  } catch {
    return false
  }
}

async function downloadPicture({ downloadUrl }: { downloadUrl: string }) {
  const response = await fetch(downloadUrl, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
  const contentType = response.headers.get('content-type') ?? ''
  if (!response.ok || !contentType.startsWith('image/')) throw new Error(`no picture: ${response.status} ${contentType}`)
  return { buffer: Buffer.from(await response.arrayBuffer()), contentType }
}

const fileOf = (link: string | undefined) => (isMetaPicture(link) ? new URL(link).pathname : null)

/**
 * Meta's link often names a server inside the customer's own network, which
 * ours cannot reach. Another click on the same ad may have brought the picture.
 */
async function samePicture(
  db: SupabaseClient, row: { account_id: string; referral: ContactReferralSource }, link: string,
): Promise<string | null> {
  if (!row.referral.source_id) return null
  const { data } = await db
    .from('ad_clicks').select('picture, referral').eq('account_id', row.account_id)
    .eq('referral->>source_id', row.referral.source_id).not('picture', 'is', null)
    .order('clicked_at', { ascending: false }).limit(20)
  const same = (data as { picture: string; referral: ContactReferralSource }[] | null)?.find((other) =>
    [other.referral.image_url, other.referral.thumbnail_url].some((l) => fileOf(l) === fileOf(link)))
  return same?.picture ?? null
}

/** Copies ad pictures into our storage: Meta's own links stop working after some days. */
export async function keepAdPictures(db: SupabaseClient, until: number): Promise<void> {
  const { data, error } = await db
    .from('ad_clicks').select('id, account_id, clicked_at, referral, picture_tries')
    .is('picture', null).lt('picture_tries', 5).order('clicked_at', { ascending: false }).limit(50)
  if (error) throw new Error(error.message)
  for (const row of data as { id: string; account_id: string; clicked_at: string; referral: ContactReferralSource; picture_tries: number }[]) {
    if (Date.now() > until) return
    const link = [row.referral.image_url, row.referral.thumbnail_url].find(isMetaPicture)
    const copied = link
      ? await mirrorInboundMedia({
          storage: db.storage, accountId: row.account_id, mediaId: `ad-${row.id}`, downloadUrl: link,
          messageTimestamp: Date.parse(row.clicked_at) / 1000, download: downloadPicture,
        })
      : null
    const picture = copied ?? (link ? await samePicture(db, row, link) : null)
    await db.from('ad_clicks').update({ picture, picture_tries: link ? row.picture_tries + 1 : 5 }).eq('id', row.id)
  }
}
