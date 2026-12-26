/** One reply as the WhatsApp messages it is sent in: an empty line starts
 *  the second one, and there are never more than two. */
export function splitReply(text: string): string[] {
  const [first, ...rest] = text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
  if (!first) return []
  return rest.length > 0 ? [first, rest.join('\n')] : [first]
}

/** How long a person would type this message. */
export const typingMs = (text: string) => Math.min(1_500 + text.length * 40, 5_000)
