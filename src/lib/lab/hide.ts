/**
 * Takes the name, numbers, addresses of mail and links out of a real chat,
 * before an AI reads it and again after.
 */
export function hidePerson(text: string, name: string | null | undefined): string {
  // Two letters can be any word: "Om" would tear holes in "Om" and "om shanti".
  const words = (name ?? '').split(/[^\p{L}\p{M}]+/u).filter((w) => w.length > 2)
  const clean = text
    .replace(/\S+@\S+/g, '…')
    .replace(/(https?:\/\/|www\.)\S+/gi, '…')
    // Phone numbers, card and order numbers, also with spaces: 6 digits or more.
    .replace(/\+?\p{Nd}(?:[\s().-]{0,2}\p{Nd}){5,}/gu, '…')
  const hidden = words.length
    ? clean.replace(new RegExp(`(?<![\\p{L}\\p{M}])(?:${words.join('|')})(?![\\p{L}\\p{M}])`, 'giu'), '…')
    : clean
  return hidden.replace(/…(?:\s*…)+/g, '…')
}
