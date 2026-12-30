import { randomUUID } from 'node:crypto'

import { csvLine } from '@/lib/contacts/export-csv'
import { isSendableMediaUrl, parseMediaUrl } from '@/lib/storage/media-ref'
import { readCsv } from '@/lib/exam/file'
import { retailerId } from './tap'
import { toPaise } from './money'
import type { ItemOption, StoreItem } from './types'

export type ItemInput = Omit<StoreItem, 'id' | 'account_id'>
export const ITEM_LIMIT = 2000

const word = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max + 1) : '')
const isPrice = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 100 && (v as number) <= 10_000_000_000

/** One item as the browser sent it; null when something in it is wrong. */
export function readItem(body: unknown): ItemInput | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const name = word(b.name, 60)
  const description = word(b.description ?? '', 600)
  const sku = word(b.sku ?? '', 60) || null
  const photo = word(b.photo_url ?? '', 1000) || null
  const gst = Number(b.gst_percent ?? 0)
  if (!name || name.length > 60 || description.length > 600 || (sku?.length ?? 0) > 60 || (sku && /__|\s/.test(sku))) return null
  if ((b.kind !== 'service' && b.kind !== 'product') || !isPrice(b.price_paise) || !(gst >= 0 && gst <= 40)) return null
  if (photo && (photo.length > 1000 || !isSendableMediaUrl(photo))) return null
  if (!Array.isArray(b.options ?? []) || !Array.isArray(b.documents ?? [])) return null
  const options: ItemOption[] = []
  for (const raw of (b.options ?? []) as Record<string, unknown>[]) {
    const option = word(raw?.name, 24)
    if (!option || option.length > 24 || (raw.price_paise != null && !isPrice(raw.price_paise))) return null
    if (options.some((o) => o.name.toLowerCase() === option.toLowerCase())) return null
    options.push({
      // The Meta catalog and buttons already sent know it by this, so it stays.
      id: typeof raw.id === 'string' && /^[a-z0-9]{8}$/.test(raw.id) ? raw.id : randomUUID().slice(0, 8),
      name: option,
      price_paise: (raw.price_paise as number | null | undefined) ?? null,
      in_stock: raw.in_stock !== false,
    })
  }
  const documents = [...new Map((b.documents as unknown[] ?? []).map((d) => word(d, 60)).filter(Boolean).map((d) => [d.toLowerCase(), d])).values()]
  if (options.length > 10 || documents.length > 20 || documents.some((d) => d.length > 60)) return null
  return {
    kind: b.kind, name, price_paise: b.price_paise, gst_percent: Math.round(gst * 100) / 100, gst_included: b.gst_included !== false, description,
    photo_url: photo, options, in_stock: b.in_stock !== false, is_on: b.is_on !== false, documents, sku,
  }
}

const HEAD = ['name', 'type', 'price', 'gst', 'gst included', 'description', 'code', 'in stock', 'options', 'documents', 'photo'] as const
const yes = (v: string) => !/^(no|n|false|0|out)$/i.test(v.trim())

export function itemsToCsv(items: Pick<StoreItem, keyof ItemInput>[]): string {
  const money = (p: number) => (p / 100).toFixed(2).replace(/\.00$/, '')
  return ['\ufeff', csvLine([...HEAD]), ...items.map((i) => csvLine([
    i.name, i.kind, money(i.price_paise), String(Number(i.gst_percent)), i.gst_included ? 'yes' : 'no', i.description, i.sku ?? '', i.in_stock ? 'yes' : 'no',
    i.options.map((o) => o.name + (o.price_paise ? `=${money(o.price_paise)}` : '')).join('; '), i.documents.join('; '), i.photo_url?.startsWith('https://') ? i.photo_url : '',
  ]))].join('')
}

/** What the file holds, and the numbers of the lines that cannot be read. Null: no name or price column. */
export function itemsFromCsv(text: string, kind: StoreItem['kind']): { items: ItemInput[]; wrong: number[] } | null {
  const [head, ...rows] = readCsv(text)
  const at = Object.fromEntries(HEAD.map((h) => [h, (head ?? []).findIndex((x) => x.trim().toLowerCase().replace(/_/g, ' ') === h)]))
  if (at.name < 0 || at.price < 0) return null
  const items: ItemInput[] = []
  const wrong: number[] = []
  rows.forEach((row, n) => {
    // csvLine puts ' before text that a spreadsheet would run.
    const cell = (name: (typeof HEAD)[number]) => (row[at[name]] ?? '').trim().replace(/^'(?=[=+\-@])/, '')
    const split = (v: string) => v.split(/[;|]/).map((x) => x.trim()).filter(Boolean)
    const options = split(cell('options')).map((o) => {
      const [name, price] = o.split('=')
      return { name: name.trim(), price_paise: price === undefined ? null : toPaise(price) ?? -1 }
    })
    const item = readItem({
      name: cell('name'),
      kind: /^serv/i.test(cell('type')) ? 'service' : /^prod/i.test(cell('type')) ? 'product' : kind,
      price_paise: toPaise(cell('price')),
      gst_percent: Number(cell('gst').replace('%', '') || 0),
      gst_included: yes(cell('gst included')),
      description: cell('description'),
      sku: cell('code'),
      in_stock: yes(cell('in stock')),
      options,
      documents: split(cell('documents')),
      photo_url: cell('photo'),
    })
    if (item) items.push(item)
    else wrong.push(n + 2)
  })
  return { items, wrong }
}

/** The file that Meta's Commerce Manager reads. Only products: services need no catalog. */
export function feedCsv(items: StoreItem[], brand: string, link: string, photos: Map<string, string>): string {
  const head = ['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'brand', 'item_group_id', 'size', 'origin_country']
  const lines = items.filter((i) => i.kind === 'product' && i.is_on).flatMap((i) => {
    const photo = (i.photo_url && (parseMediaUrl(i.photo_url) ? photos.get(i.id) : i.photo_url)) || ''
    const row = (id: string, price: number, stock: boolean, size: string) => csvLine([
      id, i.name, i.description || i.name, stock ? 'in stock' : 'out of stock', 'new', `${(price / 100).toFixed(2)} INR`, link, photo, brand, size ? retailerId(i) : '', size, 'IN',
    ])
    return i.options.length
      ? i.options.map((o) => row(retailerId(i, o.id), o.price_paise ?? i.price_paise, i.in_stock && o.in_stock, o.name))
      : [row(retailerId(i), i.price_paise, i.in_stock, '')]
  })
  return [csvLine(head), ...lines].join('')
}
