import { expect, it } from 'vitest'

import { isNew, readOld } from './history'

const at = '2026-12-20T10:00:00.000Z'

it('reads an old message with a voice note, and who wrote it', () => {
  const file = { mime_type: 'audio/mpeg', file_url: 'https://x/a' }
  expect(readOld({ id: 'm1', created_time: at, from: { id: '7' }, attachments: { data: [file] } }, '7'))
    .toMatchObject({ mid: 'm1', ours: false, text: null, files: [{ kind: 'audio', url: 'https://x/a' }] })
  expect(readOld({ id: 'm2', created_time: at, from: { id: 'page' } }, '7')).toMatchObject({ ours: true, text: '[Unsupported message]' })
})

it('leaves out what is here, also when Meta gave it another id', () => {
  const old = readOld({ id: 'm1', created_time: at, from: { id: '7' }, message: 'Hi' }, '7')
  const row = (message_id: string, content_text: string, created_at: string) => ({ message_id, content_text, created_at })
  expect(isNew(old, [row('m1', 'x', at)])).toBe(false)
  expect(isNew(old, [row('other', 'Hi', '2026-12-20T10:00:03Z')])).toBe(false)
  expect(isNew(old, [row('other', 'Hi', '2026-12-20T11:00:00Z')])).toBe(true)
})
