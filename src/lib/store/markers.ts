export interface ShopMarkers {
  send: string[]
  order: { code: string; quantity: number }[]
}

const MARKER = /\[\[\s*(SEND_ITEM|ORDER)\s*:([^\]]*)(?:\]\]|\]|$)/gi

/** Takes the markers out of a reply, also one that was cut off. */
export function readShopMarkers(raw: string): { text: string; shop: ShopMarkers | null } {
  const shop: ShopMarkers = { send: [], order: [] }
  const text = raw.replace(MARKER, (all, kind: string, body: string) => {
    // One that was cut off may not say what was meant.
    if (!all.endsWith(']')) return ''
    for (const part of body.split(',')) {
      const m = /^\s*P(\d{1,3}(?:\.\d{1,2})?)\s*(?:[x×*]\s*(\d{1,4}))?\s*$/i.exec(part)
      if (!m) continue
      if (kind.toUpperCase() === 'ORDER') shop.order.push({ code: m[1], quantity: Number(m[2] ?? 1) })
      else shop.send.push(m[1])
    }
    return ''
  })
  return { text, shop: shop.send.length || shop.order.length ? shop : null }
}
