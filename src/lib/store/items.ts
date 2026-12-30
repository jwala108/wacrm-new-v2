import type { SupabaseClient } from '@supabase/supabase-js'

import { engineSendInteractive, engineSendInteractiveList, engineSendText } from '@/lib/flows/meta-send'
import { resolveMetaMediaLink } from '@/lib/storage/media-access'
import { chatOf } from './chat'
import { StoreError } from './errors'
import { rupees } from './money'
import { itemText } from './text'
import type { StoreItem, StoreSettings } from './types'

/** What a tap on "Order" brings back: store:<item> or store:<item>:<option>. */
export const tapId = (itemId: string, optionId?: string) => ['store', itemId, optionId].filter(Boolean).join(':')
export function readTap(id: string | null): { itemId: string; optionId: string | null } | null {
  const m = /^store:([0-9a-f-]{36})(?::([\w-]{1,40}))?$/.exec(id ?? '')
  return m ? { itemId: m[1], optionId: m[2] ?? null } : null
}

/** How the Meta catalog names it. The product file uses the same. */
export const retailerId = (item: Pick<StoreItem, 'id' | 'sku'>, optionId?: string) => `${item.sku ?? item.id}${optionId ? `__${optionId}` : ''}`

/** A photo with name, price and an "Order" button. Several at once only from the Meta catalog. */
export async function sendItems(db: SupabaseClient, store: StoreSettings, contactId: string, items: StoreItem[], byAi = false): Promise<void> {
  const chat = await chatOf(db, store.account_id, contactId)
  if (!chat.open) throw new StoreError('window')
  if (!chat.whatsapp) {
    await engineSendText({ ...chat, text: items.map(itemText).join('\n\n'), aiGenerated: byAi })
    return
  }
  if (items.length > 1 && store.catalog_id) {
    await engineSendInteractive({
      ...chat,
      aiGenerated: byAi,
      interactive: {
        type: 'product_list',
        header: { type: 'text', text: 'Our products' },
        body: { text: 'Tap to see them, and put what you like in the cart.' },
        action: {
          catalog_id: store.catalog_id,
          sections: [{
            title: 'Products',
            // The first option stands for the item; WhatsApp shows the others beside it.
            product_items: items.slice(0, 30).map((i) => ({ product_retailer_id: retailerId(i, i.options.find((o) => o.in_stock)?.id) })),
          }],
        },
      },
      shown: { kind: 'buttons', header: 'Our products', body: items.map((i) => i.name).join('\n').slice(0, 1024), buttons: [{ id: 'store_catalog', title: 'View items' }] },
    })
    return
  }
  for (const item of items) {
    const image = item.photo_url ? await resolveMetaMediaLink(item.photo_url, store.account_id) : null
    await engineSendInteractive({
      ...chat,
      aiGenerated: byAi,
      interactive: {
        type: 'button',
        ...(image ? { header: { type: 'image', image: { link: image } } } : {}),
        body: { text: itemText(item) },
        action: { buttons: [{ type: 'reply', reply: { id: tapId(item.id), title: 'Order' } }] },
      },
      shown: { kind: 'buttons', body: itemText(item), buttons: [{ id: tapId(item.id), title: 'Order' }], ...(item.photo_url ? { image: item.photo_url } : {}) },
    })
  }
}

/** Which size or colour? */
export async function askOption(db: SupabaseClient, accountId: string, contactId: string, item: StoreItem): Promise<void> {
  const chat = await chatOf(db, accountId, contactId)
  await engineSendInteractiveList({
    ...chat,
    bodyText: `Which one of ${item.name} would you like?`,
    buttonLabel: 'Choose',
    sections: [{
      rows: item.options.filter((o) => o.in_stock).slice(0, 10).map((o) => ({
        id: tapId(item.id, o.id), title: o.name.slice(0, 24), description: rupees(o.price_paise ?? item.price_paise),
      })),
    }],
  })
}
