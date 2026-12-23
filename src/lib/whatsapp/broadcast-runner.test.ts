import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeDb, type FakeTables } from '@/lib/flows/fake-db.test-helper'

const h = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  onSend: null as null | (() => void),
}))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: async (args: Record<string, unknown>) => {
    h.sent.push(args)
    h.onSend?.()
    return { messageId: `wamid.${String(args.to)}` }
  },
}))

import { runBroadcast } from './broadcast-runner'

const sleep = async () => undefined

function recipient(i: number, contact: Record<string, unknown> = {}) {
  return {
    id: `r${i}`,
    broadcast_id: 'b1',
    status: 'pending',
    template_params: [`name ${i}`],
    contact: { phone: `+91900000${String(i).padStart(4, '0')}`, opted_out_at: null, deleted_at: null, ...contact },
  }
}

let tables: FakeTables
const db = () => createFakeDb(tables) as unknown as SupabaseClient
const statuses = () => tables.broadcast_recipients.map((r) => r.status)

beforeEach(() => {
  h.sent = []
  h.onSend = null
  tables = {
    broadcasts: [
      {
        id: 'b1',
        account_id: 'a1',
        status: 'sending',
        server_delivery: true,
        template_name: 'offer',
        template_language: 'en',
        header_media_url: 'https://example.com/a.jpg',
      },
    ],
    broadcast_recipients: [],
    whatsapp_config: [{ account_id: 'a1', phone_number_id: 'p1', access_token: 'x' }],
    message_templates: [],
  }
})

describe('runBroadcast', () => {
  it('sends to everyone once, with the frozen texts and media, and finishes', async () => {
    tables.broadcast_recipients = Array.from({ length: 23 }, (_, i) => recipient(i))
    await runBroadcast(db(), 'a1', 'b1', { sleep })
    expect(h.sent).toHaveLength(23)
    expect(new Set(h.sent.map((m) => m.to)).size).toBe(23)
    expect(h.sent[0]).toMatchObject({
      params: ['name 0'],
      messageParams: { headerMediaUrl: 'https://example.com/a.jpg' },
    })
    expect(new Set(statuses())).toEqual(new Set(['sent']))
    expect(tables.broadcasts[0]).toMatchObject({ status: 'sent', delivery_lease_until: null })
  })

  it('skips people who opted out or were deleted after it was made', async () => {
    tables.broadcast_recipients = [
      recipient(1),
      recipient(2, { opted_out_at: '2026-12-23T10:00:00Z' }),
      recipient(3, { deleted_at: '2026-12-23T10:00:00Z' }),
    ]
    await runBroadcast(db(), 'a1', 'b1', { sleep })
    expect(h.sent).toHaveLength(1)
    expect(statuses()).toEqual(['sent', 'skipped', 'skipped'])
    expect(tables.broadcasts[0].status).toBe('sent')
  })

  it('stops at the next batch once it is cancelled', async () => {
    tables.broadcast_recipients = Array.from({ length: 30 }, (_, i) => recipient(i))
    h.onSend = () => {
      tables.broadcasts[0].status = 'cancelled'
    }
    await runBroadcast(db(), 'a1', 'b1', { sleep })
    expect(h.sent).toHaveLength(10)
    expect(tables.broadcasts[0].status).toBe('cancelled')
    expect(statuses().filter((s) => s === 'pending')).toHaveLength(20)
  })

  it('leaves the rest for the next run when the time is up', async () => {
    tables.broadcast_recipients = [recipient(1)]
    await runBroadcast(db(), 'a1', 'b1', { sleep, budgetMs: 0 })
    expect(h.sent).toHaveLength(0)
    expect(tables.broadcasts[0]).toMatchObject({ status: 'sending', delivery_lease_until: null })
  })

  it('does not touch a broadcast that is not running', async () => {
    tables.broadcast_recipients = [recipient(1)]
    tables.broadcasts[0].status = 'cancelled'
    await runBroadcast(db(), 'a1', 'b1', { sleep })
    expect(h.sent).toHaveLength(0)
  })

  it('marks everyone failed when WhatsApp is not connected', async () => {
    tables.broadcast_recipients = [recipient(1)]
    tables.whatsapp_config = []
    await runBroadcast(db(), 'a1', 'b1', { sleep })
    expect(statuses()).toEqual(['failed'])
    expect(tables.broadcasts[0].status).toBe('failed')
  })
})
