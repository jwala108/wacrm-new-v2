import { NextResponse } from 'next/server'

import { metaToken } from '@/lib/ads/access'
import { withPage } from '@/lib/meta-pages/guard'
import { pageToken } from '@/lib/meta-pages/pages'
import { metaCall, notConnected } from '@/lib/whatsapp/phone-tools'
import { supabaseAdmin } from '@/lib/flows/admin-client'

interface Media { id: string; caption?: string; message?: string; media_url?: string; thumbnail_url?: string; full_picture?: string; media_type?: string }

/** The newest posts, to choose from for an automatic answer. */
export const GET = (request: Request) => withPage(request, async ({ page, account }) => {
  const own = await metaToken(supabaseAdmin(), account.accountId)
  if (!own) return notConnected()
  const token = await pageToken(own, page.page_id)
  const read = async (path: string) => ((await metaCall(token, path)).data ?? []) as Media[]
  const [instagram, facebook] = await Promise.allSettled([
    page.instagram_id ? read(`${page.instagram_id}/media?fields=id,caption,media_type,media_url,thumbnail_url&limit=30`) : [],
    read(`${page.page_id}/posts?fields=id,message,full_picture&limit=30`),
  ])
  if (instagram.status === 'rejected' && facebook.status === 'rejected') throw facebook.reason
  const list = (result: typeof instagram, channel: string) => (result.status === 'fulfilled' ? result.value : []).map((post) => ({
    channel, id: post.id, text: (post.caption ?? post.message ?? '').slice(0, 100),
    // A video's own address is no picture.
    image: post.thumbnail_url ?? (post.media_type === 'VIDEO' ? null : post.media_url) ?? post.full_picture ?? null,
  }))
  return NextResponse.json({ posts: [...list(instagram, 'instagram'), ...list(facebook, 'messenger')] })
})
