/** The number a finished signup window tells about, or null for any other message. */
export function readSignupMessage(origin: string, data: unknown): { phoneNumberId: string; wabaId: string } | null {
  const host = URL.canParse(origin) ? new URL(origin).hostname : ''
  if ((host !== 'facebook.com' && !host.endsWith('.facebook.com')) || typeof data !== 'string') return null
  try {
    const { type, event, data: ids } = JSON.parse(data)
    if (type !== 'WA_EMBEDDED_SIGNUP' || event !== 'FINISH' || !ids?.phone_number_id || !ids.waba_id) return null
    return { phoneNumberId: String(ids.phone_number_id), wabaId: String(ids.waba_id) }
  } catch {
    return null
  }
}
