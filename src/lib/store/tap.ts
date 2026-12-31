import type { StoreItem } from './types'

/** What a tap on "Order" brings back: store:<item> or store:<item>:<option>. */
export const tapId = (itemId: string, optionId?: string) => ['store', itemId, optionId].filter(Boolean).join(':')
export function readTap(id: string | null): { itemId: string; optionId: string | null } | null {
  const m = /^store:([0-9a-f-]{36})(?::([\w-]{1,40}))?$/.exec(id ?? '')
  return m ? { itemId: m[1], optionId: m[2] ?? null } : null
}

/** How the Meta catalog names it. The product file uses the same. */
export const retailerId = (item: Pick<StoreItem, 'id' | 'sku'>, optionId?: string) => `${item.sku ?? item.id}${optionId ? `__${optionId}` : ''}`
