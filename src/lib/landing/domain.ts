import { LANDING_HEADER } from '@/lib/landing/open'
import { pinnedFetch } from '@/lib/webhooks/pinned-fetch'

/** The bare domain a person typed, or empty. */
export async function readDomain(request: Request): Promise<string> {
  const body = (await request.json().catch(() => null)) as { domain?: unknown } | null
  return String(body?.domain ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
}

/** Whether the domain opens this app: DNS, hosting and certificate in one look. */
export async function opensUs(domain: string): Promise<boolean> {
  try {
    const answer = await pinnedFetch(`https://${domain}/p/-`, { redirect: 'manual', signal: AbortSignal.timeout(8000) })
    return answer.headers.has(LANDING_HEADER)
  } catch {
    return false
  }
}
