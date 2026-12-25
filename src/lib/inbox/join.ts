interface Ids {
  phone?: string | null
  instagram_id?: string | null
  messenger_id?: string | null
}

/** Can be the same person: joined, no phone number, Instagram or Messenger would be there twice. */
export function otherContact(a: Ids, b: Ids): boolean {
  return !(a.phone && b.phone) && !(a.instagram_id && b.instagram_id) && !(a.messenger_id && b.messenger_id)
}

/** The filter for a name or a phone number, null while there is too little to search. */
export function searchPattern(text: string): string | null {
  // What would end the filter, or stand for anything, goes.
  const words = text.replace(/[%_*,()"\\]/g, ' ').trim()
  if (words.length < 2) return null
  const digits = text.replace(/\D/g, '')
  return [`name.ilike.*${words}*`, `instagram_username.ilike.*${words.replace(/^@/, '')}*`, ...(digits.length > 3 ? [`phone_normalized.like.*${digits}*`] : [])].join(',')
}
