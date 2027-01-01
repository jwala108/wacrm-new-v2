import { isUuid } from '@/lib/api/v1/pagination'
import { customerFromChat } from '@/lib/lab/write'
import { writerRoute } from '@/lib/lab/writer-route'

export const maxDuration = 300

/** POST { conversation_id } (owner and admins) → { name }. A real chat as a test customer, without who it was. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  return writerRoute(async (db, asPerson, accountId, config) => {
    if (!isUuid(body?.conversation_id)) return null
    // Read as the person: a chat they may not see is not there.
    const { data, error } = await asPerson
      .from('conversations').select('id, contact:contacts(name)').eq('account_id', accountId).eq('id', body.conversation_id).maybeSingle()
    if (error) throw error
    if (!data) return null
    return { name: await customerFromChat(db, accountId, config, { id: data.id, name: (data.contact as unknown as { name: string | null } | null)?.name ?? null }) }
  })
}
