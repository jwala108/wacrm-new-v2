import { writeCustomers } from '@/lib/lab/write'
import { writerRoute } from '@/lib/lab/writer-route'

export const maxDuration = 300

/** POST (owner and admins): the ready customers, fitted to the draft of the knowledge base. */
export const POST = () =>
  writerRoute(async (db, accountId, config) => {
    await writeCustomers(db, accountId, config)
    return { success: true }
  })
