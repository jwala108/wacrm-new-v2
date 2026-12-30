/** For after 24 hours. Made under these names by the button in Store > Settings. */
export const STORE_TEMPLATES = { update: 'store_order_update', payment: 'store_payment_reminder', documents: 'store_documents' } as const
export type ReadyMessage = keyof typeof STORE_TEMPLATES

export const READY_MESSAGES: Record<ReadyMessage, { body: string; samples: string[] }> = {
  update: {
    body: 'Hi {{1}}, here is an update on your order #{{2}}: {{3}}. Reply here if you have a question.',
    samples: ['Asha', '1001', 'We have started work on your order'],
  },
  payment: {
    body: 'Hi {{1}}, the payment of {{2}} for your order #{{3}} is still open. Please open this chat and tap Review and pay in the bill, or reply here.',
    samples: ['Asha', '₹1,499', '1001'],
  },
  documents: {
    body: 'Hi {{1}}, we need some documents for your order #{{2}}. Please send them here: {{3}} The link works for 7 days.',
    samples: ['Asha', '1001', 'https://example.com/u/abc'],
  },
}
