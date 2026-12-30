/** Something the person can do something about; the key stands in Api.store.errors. */
export const STORE_ERRORS = [
  'store_off', 'no_lead', 'no_item', 'order_ended', 'already_paid', 'just_paid', 'bill_open', 'checking', 'window', 'no_whatsapp', 'number', 'payment_off',
  'seller', 'address', 'check_first', 'not_sent', 'no_step', 'too_much', 'cannot_undo', 'too_many', 'nothing_due', 'too_big', 'file_type', 'step_in_use', 'file_gone',
] as const
export type StoreErrorCode = (typeof STORE_ERRORS)[number]

export class StoreError extends Error {
  constructor(readonly code: StoreErrorCode, readonly detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'StoreError'
  }
}

/** The database refuses with the same words (migration 202). */
export function storeError(error: { message: string }): Error {
  const code = STORE_ERRORS.find((c) => c === error.message)
  return code ? new StoreError(code) : new Error(error.message)
}
