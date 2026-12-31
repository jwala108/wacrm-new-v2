import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

process.env.ENCRYPTION_KEY ??= randomBytes(32).toString('hex')

import { listText, sellingRules } from './ai'
import { billMessage, readAddress, readLookup, sellerComplete } from './bill'
import { fileType, lockFile, openFile } from './files'
import { readCart } from './inbound'
import { feedCsv, itemsFromCsv, itemsToCsv, readItem } from './list'
import { readShopMarkers } from './markers'
import { dueOf, lineOf, owedOf, payState, rupees, sumsOf, toPaise } from './money'
import { billUnknown } from './orders'
import { readForm } from './read'
import { readSettings, readSteps } from './settings'
import { STATES } from './states'
import { readTap, retailerId, tapId } from './tap'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { READY_MESSAGES } from './templates'
import { documentsText, fillText } from './text'
import type { OrderLine, StoreItem, StoreOrder, StoreSettings } from './types'

vi.mock('server-only', () => ({}))

const ID = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const item = (more: Partial<StoreItem> = {}): StoreItem => ({
  id: ID, account_id: ID2, kind: 'product', name: 'T-shirt', price_paise: 599_00, gst_percent: 5, gst_included: true, description: 'Cotton', photo_url: null,
  options: [], in_stock: true, is_on: true, documents: [], sku: null, ...more,
})
const money = (more: Partial<StoreOrder> = {}) => ({
  status: 'open' as const, total_paise: 1000, paid_paise: 0, refunded_paise: 0, refunding_paise: 0, refund_failed: false, bill_status: null, ...more,
})

describe('money', () => {
  it('reads what people type', () => {
    expect(['499', '1,499.50', '₹ 20', 'Rs. 5', '0.5'].map(toPaise)).toEqual([49900, 149950, 2000, 500, 50])
    expect(['', 'abc', '-5', '1.234', '5 00 0.1.2', '99999999999'].map(toPaise)).toEqual([null, null, null, null, null, null])
  })
  it('shows rupees the Indian way', () => {
    expect(rupees(1_00_000_00)).toBe('₹1,00,000')
    expect(rupees(1499_50)).toBe('₹1,499.50')
  })
  it('always adds up the way WhatsApp checks it, for any price, rate and quantity', () => {
    for (const gst_included of [true, false])
      for (const gst_percent of [0, 0.25, 3, 5, 12, 18, 28, 40])
        for (const price of [100, 101, 333, 99_99, 1_499_00, 12_345_67])
          for (const quantity of [1, 2, 3, 7, 99, 9999]) {
            const lines = [{ quantity, ...lineOf({ gst_percent, gst_included }, price, quantity) }, { quantity: 2, ...lineOf({ gst_percent: 18, gst_included: true }, 777, 2) }]
            const s = sumsOf(lines, 50_00, 10_00)
            expect(s.subtotal_paise).toBe(lines.reduce((sum, l) => sum + l.net_paise * l.quantity, 0))
            expect(s.subtotal_paise + s.tax_paise + s.delivery_paise - s.discount_paise).toBe(s.total_paise)
            expect(s.tax_paise).toBeGreaterThanOrEqual(0)
            // The customer pays the price of the list, to the paisa.
            if (gst_included) expect(lines[0].total_paise).toBe(price * quantity)
          }
  })
  it('never lets a discount go below nothing', () => {
    expect(sumsOf([{ quantity: 1, net_paise: 100, total_paise: 100 }], 0, 500).total_paise).toBe(0)
  })
  it('says how an order is paid', () => {
    expect(payState(money())).toBe('due')
    expect(payState(money({ paid_paise: 400 }))).toBe('part')
    expect(payState(money({ bill_status: 'checking' }))).toBe('checking')
    expect(payState(money({ paid_paise: 1000 }))).toBe('paid')
    expect(payState(money({ paid_paise: 2000 }))).toBe('extra')
    expect(payState(money({ status: 'cancelled' }))).toBe('none')
    expect(payState(money({ status: 'cancelled', paid_paise: 1000 }))).toBe('refund_due')
    expect(payState(money({ status: 'cancelled', paid_paise: 1000, refunding_paise: 1000 }))).toBe('refunding')
    expect(payState(money({ status: 'cancelled', paid_paise: 1000, refunded_paise: 1000 }))).toBe('refunded')
    expect(payState(money({ paid_paise: 1000, refunded_paise: 200 }))).toBe('part_refunded')
    expect(payState(money({ paid_paise: 1000, refund_failed: true }))).toBe('refund_due')
    expect(dueOf(money({ status: 'cancelled' }))).toBe(0)
    expect(owedOf(money({ paid_paise: 1500, refunding_paise: 200 }))).toBe(300)
  })
})

describe('the bill', () => {
  it('gives a bill up only when Meta says it does not know it', () => {
    const err = (httpStatus: number, code: number | null) => billUnknown(new MetaApiError('x', { httpStatus, code }))
    expect([err(400, 100), err(404, null)]).toEqual([true, true])
    expect([err(429, null), err(400, 80007), err(400, 130429), err(403, 10), err(400, 200), err(401, 190), err(500, 1), billUnknown(new TypeError('fetch failed'))]).not.toContain(true)
  })

  const seller = { name: 'Shop', address_line1: '1 MG Road', city: 'Pune', zone_code: 'MH', postal_code: '411001' }
  const line: OrderLine = { item_id: ID, option_id: null, name: 'x'.repeat(80), quantity: 2, net_paise: 100, total_paise: 236, gst_percent: 18 }
  const order = { number: 1001, kind: 'service' as const, address: null, subtotal_paise: 200, tax_paise: 36, delivery_paise: 0, discount_paise: 0, total_paise: 236 }
  const bill = { reference_id: 'r1', amount_paise: 236, configuration: 'main', expires_at: '2027-01-01T00:00:00Z' }
  const read = (m: Record<string, unknown>) => (m as { action: { parameters: { total_amount: { value: number }; type: string; payment_settings: { payment_gateway: object }[]; order: { subtotal: { value: number }; tax: { value: number }; items: { name: string; quantity: number; amount: { value: number }; country_of_origin: string }[] } } } }).action.parameters

  it('has lines that add up, the origin the law wants, and names of 60 letters', () => {
    const p = read(billMessage(order, [line], bill, seller, 'b'))
    expect(p.type).toBe('digital-goods')
    expect(p.order.items[0].name).toHaveLength(60)
    expect(p.order.items[0].country_of_origin).toBe('India')
    expect(p.order.items.reduce((s, i) => s + i.amount.value * i.quantity, 0)).toBe(p.order.subtotal.value)
    expect(p.order.subtotal.value + p.order.tax.value).toBe(p.total_amount.value)
  })
  it('asks for the rest as one line, and leaves UPI out above its limit', () => {
    const p = read(billMessage(order, [line], { ...bill, amount_paise: 100 }, seller, 'b'))
    expect(p.order.items).toHaveLength(1)
    expect(p.order.subtotal.value).toBe(100)
    const big = read(billMessage(order, [line], { ...bill, amount_paise: 6_00_000_00 }, seller, 'b'))
    expect(big.payment_settings[0].payment_gateway).toHaveProperty('enabled_payment_options', ['web'])
    expect(p.payment_settings[0].payment_gateway).not.toHaveProperty('enabled_payment_options')
  })
  it('knows a complete seller, by letters Meta knows', () => {
    expect(sellerComplete(seller)).toBe(true)
    expect(sellerComplete({ ...seller, postal_code: '41' })).toBe(false)
    expect(new Set(STATES.map(([code]) => code)).size).toBe(36)
  })
  it('counts money only when Meta says captured, with an id, in rupees', () => {
    const paid = (more = {}, transaction = {}) => ({ payments: [{ reference_id: 'r1', status: 'captured', currency: 'INR', amount: { value: 23600, offset: 100 }, transactions: [{ id: 't1', pg_transaction_id: 'pay_1', status: 'success', method: { type: 'upi' }, ...transaction }], ...more }] })
    expect(readLookup(paid(), 'r1')).toMatchObject({ captured: true, amount_paise: 23600, transaction_id: 'pay_1', method: 'upi' })
    expect(readLookup(paid(), 'r2').found).toBe(false)
    expect(readLookup(paid({ currency: 'USD' }), 'r1').captured).toBe(false)
    expect(readLookup(paid({ status: 'pending' }), 'r1').captured).toBe(false)
    expect(readLookup(paid({}, { id: undefined, pg_transaction_id: undefined }), 'r1').captured).toBe(false)
    expect(readLookup(paid({}, { status: 'failed' }), 'r1').captured).toBe(false)
    expect(readLookup(paid({ status: 'pending' }, { status: 'pending' }), 'r1').checking).toBe(true)
    expect(readLookup(paid({}, { refunds: [{ id: 'rf', amount: { value: 100, offset: 100 }, status: 'success' }] }), 'r1').refunds).toEqual([{ id: 'rf', amount_paise: 100, status: 'done' }])
    expect(readLookup(null, 'r1').found).toBe(false)
  })
  it('reads the address form, and refuses half an address', () => {
    const values = { name: 'Asha', phone_number: '91', house_number: '12', building_name: 'Sun', address: 'MG Road', city: 'Pune', state: 'MH', in_pin_code: 411001 }
    expect(readAddress(JSON.stringify({ values }))).toMatchObject({ address_line1: '12, Sun, MG Road', postal_code: '411001' })
    expect(readAddress(JSON.stringify({ values: { ...values, in_pin_code: '1' } }))).toBeNull()
    expect(readAddress('nonsense')).toBeNull()
  })
})

describe('the price list', () => {
  it('comes back from its own file the same', () => {
    const items = [
      item({ sku: 'TS-1', options: [{ id: 'aaaaaaaa', name: 'M', price_paise: null, in_stock: true }, { id: 'bbbbbbbb', name: 'XL', price_paise: 649_50, in_stock: true }] }),
      item({ kind: 'service', name: '=GST, "new"', gst_included: false, gst_percent: 18, documents: ['PAN card', 'Photo'], in_stock: false }),
    ]
    const back = itemsFromCsv(itemsToCsv(items), 'service')!
    expect(back.wrong).toEqual([])
    const plain = (i: Partial<StoreItem>) => ({ kind: i.kind, name: i.name, price: i.price_paise, gst: i.gst_percent, inc: i.gst_included, stock: i.in_stock, docs: i.documents, sku: i.sku, options: i.options!.map((o) => [o.name, o.price_paise]) })
    expect(back.items.map(plain)).toEqual(items.map(plain))
  })
  it('names the lines it cannot read, and refuses a file with no name or price', () => {
    expect(itemsFromCsv('name,price\nA,100\nB,free\n,5\nC,"1,200"', 'product')).toMatchObject({ wrong: [3, 4], items: [{ name: 'A' }, { name: 'C', price_paise: 120000 }] })
    expect(itemsFromCsv('title,cost\nA,1', 'product')).toBeNull()
  })
  it('refuses what does not fit', () => {
    const good = { name: 'A', kind: 'service', price_paise: 100 }
    expect(readItem(good)).toMatchObject({ gst_included: true, is_on: true })
    for (const bad of [{ price_paise: 1.5 }, { price_paise: 50 }, { name: '' }, { kind: 'x' }, { gst_percent: 41 }, { sku: 'a b' }, { sku: 'a__b' }, { photo_url: 'javascript:alert(1)' }, { options: [{ name: 'S' }, { name: 's' }] }])
      expect(readItem({ ...good, ...bad }), JSON.stringify(bad)).toBeNull()
  })
  it('gives Meta only products that are on, one line for each option', () => {
    const csv = feedCsv([item({ options: [{ id: 'aaaaaaaa', name: 'M', price_paise: null, in_stock: false }] }), item({ kind: 'service', name: 'Secret' }), item({ is_on: false, name: 'Hidden' })], 'Shop', 'https://x.test', new Map())
    expect(csv.trim().split('\r\n')).toHaveLength(2)
    expect(csv).toContain(`${ID}__aaaaaaaa`)
    expect(csv).toContain('out of stock')
    expect(csv).not.toMatch(/Secret|Hidden/)
  })
})

describe('taps and carts', () => {
  it('reads only its own taps', () => {
    expect(readTap(tapId(ID, 'aaaaaaaa'))).toEqual({ itemId: ID, optionId: 'aaaaaaaa' })
    expect(readTap(tapId(ID))).toEqual({ itemId: ID, optionId: null })
    expect(readTap('store:1')).toBeNull()
    expect(readTap(null)).toBeNull()
  })
  it('takes our price for a cart, and says what is odd', () => {
    const list = [item({ sku: 'TS-1' }), item({ id: ID2, name: 'Cap', in_stock: false })]
    expect(readCart(list, [{ product_retailer_id: 'TS-1', quantity: '2', item_price: 599 }] as never)).toEqual({ wanted: [{ item_id: ID, option_id: null, quantity: 2 }], problems: [] })
    const odd = readCart(list, [{ product_retailer_id: 'TS-1', quantity: 1, item_price: 1 }, { product_retailer_id: ID2, quantity: 1, item_price: 599 }, { product_retailer_id: 'gone', quantity: 1 }, { product_retailer_id: 'TS-1', quantity: -1 }] as never)
    expect(odd.wanted).toHaveLength(1)
    expect(odd.problems).toHaveLength(4)
    expect(retailerId(list[0])).toBe('TS-1')
  })
  it('reads an order form', () => {
    const line = { item_id: ID, quantity: 1 }
    expect(readForm({ lines: [line] })).toMatchObject({ discount: 0, delivery: undefined, address: null })
    for (const bad of [{ lines: [] }, { lines: [{ ...line, quantity: 0 }] }, { lines: [{ ...line, price_paise: -1 }] }, { lines: [line], discount_paise: -5 }, { lines: [line], delivery_paise: 0.5 }, { lines: [line], address: { name: 'x' } }])
      expect(readForm(bad), JSON.stringify(bad)).toBeNull()
  })
})

describe('the AI agent', () => {
  it('takes the markers out, also a broken one', () => {
    expect(readShopMarkers('Here you go.\n[[SEND_ITEM: P1, P4]]')).toEqual({ text: 'Here you go.\n', shop: { send: ['1', '4'], order: [] } })
    expect(readShopMarkers('Done.\n[[ORDER: P1.2 x 3]]').shop).toEqual({ send: [], order: [{ code: '1.2', quantity: 3 }] })
    expect(readShopMarkers('Hi [[ORDER: P1 x 1').text).toBe('Hi ')
    expect(readShopMarkers('Hi [[ORDER: P1 x 1').shop).toBeNull()
    expect(readShopMarkers('[[ORDER: free x 1]]').shop).toBeNull()
  })
  it('knows the list, and may take orders only when switched on', () => {
    const list = [item({ gst_included: false, options: [{ id: 'a', name: 'M', price_paise: 700_00, in_stock: false }] })]
    expect(listText(list, 1)).toMatch(/P1: T-shirt, ₹599 plus 5% GST[\s\S]*P1\.1 M ₹700 \(out of stock\)/)
    const rules = (ai_sells: boolean) => sellingRules({ ai_sells, payment_on: true } as StoreSettings, list)
    expect(rules(true)).toContain('[[ORDER:')
    expect(rules(false)).not.toContain('[[ORDER:')
    expect(sellingRules({ ai_sells: true } as StoreSettings, [])).toBe('')
  })
})

describe('documents', () => {
  it('are locked with a key of their own, and cannot be changed unseen', () => {
    const { locked, key } = lockFile(Buffer.from('%PDF-1.4 secret'))
    expect(locked.toString('latin1')).not.toContain('secret')
    expect(openFile(locked, key).toString()).toBe('%PDF-1.4 secret')
    locked[40] ^= 1
    expect(() => openFile(locked, key)).toThrow()
    expect(() => openFile(lockFile(Buffer.from('a')).locked, key)).toThrow()
  })
  it('are known by their first bytes, not their name', () => {
    expect(fileType(Buffer.from('%PDF-1.7'))).toBe('application/pdf')
    expect(fileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(fileType(Buffer.from('<html><script>'))).toBeNull()
    expect(fileType(Buffer.from('<svg xmlns='))).toBeNull()
  })
  it('are asked for by name, with the reason when one was wrong', () => {
    const text = documentsText(7, [{ name: 'PAN', status: 'missing', reason: null }, { name: 'Photo', status: 'again', reason: 'blurred' }, { name: 'Bill', status: 'ok', reason: null }], 'L')
    expect(text).toContain('• PAN')
    expect(text).toContain('• Photo, once more: blurred')
    expect(text).not.toContain('Bill')
  })
})

describe('settings', () => {
  it('takes only what fits', () => {
    expect(readSettings({ pay_days: [3, 1, 3], configuration: ' main ', account_id: 'x', is_on: false })).toEqual({ pay_days: [1, 3], configuration: 'main' })
    for (const bad of [{ kind: 'x' }, { pay_days: [0] }, { payment_on: 'yes' }, { catalog_id: 'abc' }, { delete_after_days: -1 }, { seller: { zone_code: 'mh' } }, { delivery_paise: 1.5 }]) expect(readSettings(bad), JSON.stringify(bad)).toBeNull()
  })
  it('wants a first step that is open and a later one that closes', () => {
    const step = (more = {}) => ({ name: 'A', message: '', wa_status: 'processing', ...more })
    expect(readSteps([step(), step({ is_done: true })], 'service')).toHaveLength(2)
    expect(readSteps([step({ is_done: true }), step()], 'service')).toBeNull()
    expect(readSteps([step(), step()], 'service')).toBeNull()
    expect(readSteps([step({ asks_documents: true }), step({ asks_documents: true }), step({ is_done: true })], 'service')).toBeNull()
  })
  it('fills a message, and leaves words that are no blank alone', () => {
    expect(fillText('Hi {name}, #{number} {other}', { name: '$& {total}', number: 5, items: '', total: 'T', link: '', documents: '' })).toBe('Hi $& {total}, #5 {other}')
  })
  it('has an example for every blank of a ready message', () => {
    for (const { body, samples } of Object.values(READY_MESSAGES)) expect(body.match(/\{\{\d\}\}/g)).toHaveLength(samples.length)
  })
})
