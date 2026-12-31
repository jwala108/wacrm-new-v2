import { rupees } from './money'

// What the customer reads. The words of the steps are the client's own.

export interface Blanks {
  name: string
  number: number
  items: string
  total: string
  link: string
  documents: string
}

export function fillText(text: string, blanks: Blanks): string {
  return text.replace(/\{(name|number|items|total|link|documents)\}/g, (_, key: keyof Blanks) => String(blanks[key])).trim()
}

/** "GST registration, 2 x T-shirt (M)" */
export function itemsText(lines: { name: string; quantity: number }[]): string {
  return lines.map((l) => (l.quantity > 1 ? `${l.quantity} x ${l.name}` : l.name)).join(', ')
}

export const paidText = (paise: number, number: number) => `We have received your payment of ${rupees(paise)} for order #${number}. Thank you.`
export const refundedText = (paise: number, number: number) =>
  `${rupees(paise)} for order #${number} is on its way back to you. Your bank can take 5 to 7 working days.`
export const cancelledText = (number: number) => `Your order #${number} is cancelled.`
export const payReminderText = (paise: number, number: number) =>
  `The payment of ${rupees(paise)} for order #${number} is still open. Please tap "Review and pay" in the bill above.`

export function documentsText(number: number, documents: { name: string; status: string; reason: string | null }[], link: string): string {
  const again = documents.filter((d) => d.status === 'again')
  const missing = documents.filter((d) => d.status === 'missing')
  return [
    `For order #${number} we still need:`,
    ...missing.map((d) => `• ${d.name}`),
    ...again.map((d) => `• ${d.name}, once more${d.reason ? `: ${d.reason}` : ''}`),
    '',
    `Please send them here: ${link}`,
  ].join('\n')
}

export function itemText(item: { name: string; description: string; price_paise: number; gst_percent: number; gst_included: boolean }): string {
  const gst = Number(item.gst_percent) > 0 ? (item.gst_included ? ' including GST' : ` + ${Number(item.gst_percent)}% GST`) : ''
  return [`*${item.name}*`, `${rupees(item.price_paise)}${gst}`, item.description].filter(Boolean).join('\n').slice(0, 1024)
}
