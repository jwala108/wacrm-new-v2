import { randomInt } from 'node:crypto'

import { refText } from '@/lib/ads/clicks'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { googleClick } from '@/lib/landing/lead'
import { esc, STYLE } from '@/lib/landing/page'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

// Without the letters and digits that look alike.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const html = (body: string, status = 200) =>
  new Response(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${STYLE}
main{max-width:460px;text-align:center}a{display:block;font-weight:700;padding:15px;border-radius:10px;background:#0b7a4b;color:#fff;text-decoration:none}</style>${body}</html>`, {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })

/**
 * The link for Google ads that lead to WhatsApp. It keeps Google's click under
 * a code that stands in the visitor's message, so the CRM knows whose click it
 * was. A page with a button, because Google refuses ads whose address jumps
 * to another site by itself.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const db = supabaseAdmin()
  const { data: link, error } = await db
    .from('google_ads_config').select('account_id, link_phone, link_text, accounts!inner(name, disabled_at)')
    .eq('link_slug', (await params).slug.toLowerCase()).is('accounts.disabled_at', null).maybeSingle()
  if (error) throw new Error(error.message)
  if (!link?.link_phone) return html('<title>Not found</title><main><p>This page is not available.</p></main>', 404)

  let text: string = link.link_text || 'Hi'
  const click = googleClick(new URL(request.url).searchParams)
  if (click && (await checkRateLimit(`link:${getClientIp(request)}`, { limit: 60, windowMs: 60_000 })).success) {
    const code = Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
    const { error: failed } = await db.from('link_clicks').insert({ code, account_id: link.account_id, click })
    // The visitor can write in any case; only the click is lost.
    if (failed) console.error('[link] saving a click failed:', failed.message)
    else text += ` ${refText(code)}`
  }
  const name = esc((link.accounts as unknown as { name: string }).name)
  return html(`<title>${name}</title><main><h1>${name}</h1><a href="https://wa.me/${link.link_phone}?text=${encodeURIComponent(text)}">Chat on WhatsApp</a></main>`)
}
