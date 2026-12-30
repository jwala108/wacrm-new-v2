// The product file for Meta's Commerce Manager, which reads it every day.
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { loadAccountMetaCredentials } from '@/lib/flows/meta-send'
import { parseMediaUrl } from '@/lib/storage/media-ref'
import { feedCsv } from '@/lib/store/list'
import { allItems } from '@/lib/store/orders'
import { verifyPhoneNumber } from '@/lib/whatsapp/meta-api'

const WEEK_S = 7 * 24 * 3600

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const db = supabaseAdmin()
  const { data: store } = /^[0-9a-f]{48}$/.test(token)
    ? await db.from('store_settings').select('account_id, seller, account:accounts(name, brand_name, disabled_at)').eq('feed_token', token).eq('is_on', true).maybeSingle()
    : { data: null }
  const account = store?.account as unknown as { name: string; brand_name: string | null; disabled_at: string | null } | undefined
  if (!store || !account || account.disabled_at) return new Response('Not found', { status: 404 })

  const items = await allItems(db, store.account_id)
  const photos = new Map<string, string>()
  const own = items.flatMap((i) => {
    const ref = parseMediaUrl(i.photo_url)
    return ref?.owner.kind === 'account' && ref.owner.id === store.account_id ? [{ id: i.id, ref }] : []
  })
  for (const bucket of new Set(own.map((p) => p.ref.bucket))) {
    const here = own.filter((p) => p.ref.bucket === bucket)
    const { data } = await db.storage.from(bucket).createSignedUrls(here.map((p) => p.ref.path), WEEK_S)
    data?.forEach((signed, n) => signed.signedUrl && photos.set(here[n].id, signed.signedUrl))
  }
  // A tap on a product outside WhatsApp opens the chat with the business.
  const number = await loadAccountMetaCredentials(db, store.account_id)
    .then((c) => verifyPhoneNumber(c)).then((p) => p.display_phone_number.replace(/\D/g, '')).catch(() => '')
  return new Response(feedCsv(items, store.seller?.name || account.brand_name || account.name, number ? `https://wa.me/${number}` : '', photos), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}
