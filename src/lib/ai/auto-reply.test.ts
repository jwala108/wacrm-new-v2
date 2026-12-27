import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiConfig } from './types'

// Shared, hoisted mock state so the module mocks can close over it.
const h = vi.hoisted(() => ({
  loadAiConfig: vi.fn(),
  stoppedByLimit: vi.fn(),
  buildConversationContext: vi.fn(),
  buildKnowledgeBlock: vi.fn(),
  recordUnanswered: vi.fn(),
  loadCustomerContext: vi.fn(),
  markLeadStage: vi.fn(),
  generateReply: vi.fn(),
  engineSendText: vi.fn(),
  loadAccountMetaCredentials: vi.fn(),
  sendTypingIndicator: vi.fn(),
  notifyTeam: vi.fn(),
  broadcastTextFor: vi.fn(),
  takeBackIfQuiet: vi.fn(),
  currentReplyCount: vi.fn(),
  lastAiMessageAt: vi.fn(),
  state: {
    conv: null as Record<string, unknown> | null,
    autoResponders: [] as { id: string }[],
    claim: true as boolean,
    handOver: { user: null, waits: false } as { user: string | null; waits: boolean },
    pauseWins: true as boolean,
    updatePayload: null as Record<string, unknown> | null,
    updates: [] as { payload: Record<string, unknown>; isNull: string[] }[],
    rpcCalls: [] as { name: string; args: unknown }[],
    latestInbound: [] as { message_id: string; created_at?: string }[],
  },
}))

vi.mock('@/lib/billing/stopped', () => ({ stoppedByLimit: h.stoppedByLimit }))
vi.mock('./config', () => ({ loadAiConfig: h.loadAiConfig }))
vi.mock('./context', async (original) => ({
  ...(await original<typeof import('./context')>()),
  buildConversationContext: h.buildConversationContext,
}))
vi.mock('./notify-team', () => ({ notifyTeam: h.notifyTeam }))
vi.mock('./broadcast-text', () => ({ broadcastTextFor: h.broadcastTextFor }))
vi.mock('./pause', async (original) => ({
  ...(await original<typeof import('./pause')>()),
  takeBackIfQuiet: h.takeBackIfQuiet,
  currentReplyCount: h.currentReplyCount,
  lastAiMessageAt: h.lastAiMessageAt,
}))
vi.mock('./sections', () => ({
  buildKnowledgeBlock: h.buildKnowledgeBlock,
  recordUnanswered: h.recordUnanswered,
}))
vi.mock('./customer', () => ({ loadCustomerContext: h.loadCustomerContext }))
vi.mock('./stage-marking', () => ({ markLeadStage: h.markLeadStage }))
vi.mock('./generate', () => ({ generateFreshReply: h.generateReply }))
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: h.engineSendText,
  loadAccountMetaCredentials: h.loadAccountMetaCredentials,
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTypingIndicator: h.sendTypingIndicator,
}))
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'automations') {
        // .select().eq().eq().in().limit() → active auto-responders
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          limit: () =>
            Promise.resolve({ data: h.state.autoResponders, error: null }),
        }
        return chain
      }
      if (table === 'messages') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: () =>
            Promise.resolve({ data: h.state.latestInbound, error: null }),
        }
        return chain
      }
      // conversations
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({ data: h.state.conv, error: null }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          h.state.updatePayload = { ...h.state.updatePayload, ...payload }
          const record = { payload, isNull: [] as string[] }
          h.state.updates.push(record)
          // Awaitable like a PostgREST filter: .eq()/.is() chain, .select()
          // returns the rows that matched.
          const filter = Object.assign(Promise.resolve({ error: null }), {
            eq: () => filter,
            is: (column: string) => {
              record.isNull.push(column)
              return filter
            },
            select: () =>
              Promise.resolve({
                data: h.state.pauseWins ? [{ id: 'conv-1' }] : [],
                error: null,
              }),
          })
          return filter
        },
      }
    },
    rpc: (name: string, args: unknown) => {
      h.state.rpcCalls.push({ name, args })
      if (name === 'hand_over_lead') {
        return Promise.resolve({ data: h.state.handOver, error: null })
      }
      return Promise.resolve({ data: h.state.claim, error: null })
    },
  }),
}))

import { dispatchInboundToAiReply } from './auto-reply'
import { READY_MADE_HANDOFF_MESSAGE, READY_MADE_INSTRUCTIONS } from './instructions'

const ARGS = {
  accountId: 'acct-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
  configOwnerUserId: 'user-1',
  inboundMessageId: 'wamid.inbound-1',
}

function aiConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai',
    model: 'gpt-test',
    baseUrl: null,
    apiKey: 'sk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
    handoffMessage: null,
    draftEnabled: true,
    resumeAfterHours: 24,
    replyCountResetHours: 24,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  // The wait for more messages is over at once.
  vi.stubGlobal('setTimeout', (done: () => void) => queueMicrotask(done))
  h.state.conv = {
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_reply_count: 0,
  }
  h.state.autoResponders = []
  h.state.handOver = { user: null, waits: false }
  h.state.claim = true
  h.state.pauseWins = true
  h.state.updatePayload = null
  h.state.updates = []
  h.state.rpcCalls = []
  h.state.latestInbound = [{ message_id: 'wamid.inbound-1' }]
  h.stoppedByLimit.mockResolvedValue(new Set())
  h.loadAiConfig.mockResolvedValue(aiConfig())
  h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'hi' }])
  h.buildKnowledgeBlock.mockResolvedValue({ text: '', sections: [] })
  h.loadCustomerContext.mockResolvedValue('')
  h.markLeadStage.mockResolvedValue('none')
  h.recordUnanswered.mockResolvedValue(undefined)
  h.generateReply.mockResolvedValue({ text: 'Hello!', handoff: false, unanswered: [] })
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'm1' })
  h.loadAccountMetaCredentials.mockResolvedValue({
    phoneNumberId: 'pn-1',
    accessToken: 'tok',
  })
  h.sendTypingIndicator.mockResolvedValue(undefined)
  h.notifyTeam.mockResolvedValue(undefined)
  h.broadcastTextFor.mockResolvedValue(null)
  h.takeBackIfQuiet.mockResolvedValue(false)
  h.currentReplyCount.mockImplementation(async (_db, _id, count) => count)
  h.lastAiMessageAt.mockResolvedValue(null)
})

describe('dispatchInboundToAiReply — eligibility gates', () => {
  it('claims a slot and sends on the happy path', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toEqual([
      {
        name: 'claim_ai_reply_slot',
        args: { conversation_id: 'conv-1', max_replies: 3 },
      },
    ])
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
  })

  it('gives the model the knowledge base, the customer and the ready-made instructions', async () => {
    h.buildKnowledgeBlock.mockResolvedValue({
      text: 'Returns accepted within 30 days.',
      sections: [],
    })
    h.loadCustomerContext.mockResolvedValue('First came from this ad: Free site visit')
    await dispatchInboundToAiReply(ARGS)
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(systemPrompt).toContain('Returns accepted within 30 days.')
    expect(systemPrompt).toContain('First came from this ad: Free site visit')
    expect(systemPrompt).toContain(READY_MADE_INSTRUCTIONS)
  })

  it("uses the account's own instructions instead when it wrote some", async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ systemPrompt: 'Be brief.' }))
    await dispatchInboundToAiReply(ARGS)
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(systemPrompt).toContain('Be brief.')
    expect(systemPrompt).not.toContain(READY_MADE_INSTRUCTIONS)
  })

  it('keeps unanswered questions and checks the lead stage after the send', async () => {
    const unanswered = [{ question: 'EMI?', section: 'Solar' }]
    h.generateReply.mockResolvedValue({ text: 'I will check.', handoff: false, unanswered })
    await dispatchInboundToAiReply(ARGS)
    expect(h.recordUnanswered).toHaveBeenCalledWith(expect.anything(), 'acct-1', [], unanswered)
    expect(h.markLeadStage).toHaveBeenCalledTimes(1)
    const sent = h.engineSendText.mock.invocationCallOrder[0]
    expect(sent).toBeLessThan(h.markLeadStage.mock.invocationCallOrder[0])
  })

  it('stays silent once the AI has reached its own limit', async () => {
    h.stoppedByLimit.mockResolvedValueOnce(new Set(['acct-1']))
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
  })

  it('stands down when an active message-level automation exists', async () => {
    h.state.autoResponders = [{ id: 'auto-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })

  it('does not send when the atomic slot claim loses the race', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    // It still attempts the claim, but the send is skipped.
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when the slot claim is refused after a human takeover', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('leaves the reply to the newer run when another inbound arrived', async () => {
    h.state.latestInbound = [{ message_id: 'wamid.inbound-2' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toHaveLength(0)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('replies when the triggering inbound is still the latest', async () => {
    h.state.latestInbound = [{ message_id: 'wamid.inbound-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('sends a reply of two parts as two messages for one slot', async () => {
    h.generateReply.mockResolvedValue({ text: 'Hi\n\nYour name?', handoff: false, unanswered: [] })
    await dispatchInboundToAiReply({ ...ARGS, accountId: 'acct-parts' })
    expect(h.engineSendText.mock.calls.map(([sent]) => sent.text)).toEqual(['Hi', 'Your name?'])
    expect(h.state.rpcCalls).toHaveLength(1)
  })

  it('drops the second part when the customer wrote in between', async () => {
    h.generateReply.mockResolvedValue({ text: 'Hi\n\nYour name?', handoff: false, unanswered: [] })
    h.engineSendText.mockImplementation(async () => {
      h.state.latestInbound = [{ message_id: 'wamid.inbound-2' }]
      return { whatsapp_message_id: 'm1' }
    })
    await dispatchInboundToAiReply({ ...ARGS, accountId: 'acct-parts' })
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    expect(h.markLeadStage).toHaveBeenCalledTimes(1)
  })

  it('skips when AI is off / not configured', async () => {
    h.loadAiConfig.mockResolvedValue(null)
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when auto-reply is disabled for the account', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when a human agent is assigned', async () => {
    h.state.conv = {
      assigned_agent_id: 'agent-9',
      ai_autoreply_disabled: false,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })

  it('skips when auto-reply was disabled on this conversation', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: true,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('hands over instead of going silent when the reply cap is reached', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 3,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ text: READY_MADE_HANDOFF_MESSAGE }),
    )
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
  })

  it('skips when there is nothing to reply to', async () => {
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — typing indicator (#527)', () => {
  it('shows "typing…" on the inbound wamid before calling the LLM', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.loadAccountMetaCredentials).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
    )
    expect(h.sendTypingIndicator).toHaveBeenCalledTimes(1)
    expect(h.sendTypingIndicator).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'tok',
      messageId: 'wamid.inbound-1',
    })
    // Ordering: the indicator goes out while the customer waits on the
    // model, not after the reply is already generated.
    const typingOrder = h.sendTypingIndicator.mock.invocationCallOrder[0]
    const llmOrder = h.generateReply.mock.invocationCallOrder[0]
    expect(typingOrder).toBeLessThan(llmOrder)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('still sends the reply when the indicator request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.sendTypingIndicator.mockRejectedValue(new Error('Meta API error: 400'))
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('typing indicator failed'),
      expect.any(Error),
    )
    warn.mockRestore()
  })

  it('still sends the reply when the WhatsApp credentials cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.loadAccountMetaCredentials.mockRejectedValue(
      new Error('WhatsApp not configured for this account'),
    )
    await dispatchInboundToAiReply(ARGS)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('skips the indicator when no inbound wamid is supplied', async () => {
    const { inboundMessageId: _omit, ...legacyArgs } = ARGS
    void _omit
    await dispatchInboundToAiReply(legacyArgs)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('does not fire when a gate short-circuits before the LLM', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — handoff', () => {
  it("sends the account's own handover message", async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffMessage: 'One moment please.' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'One moment please.' }),
    )
  })

  it('says and assigns nothing when another run or a person got there first', async () => {
    h.state.pauseWins = false
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.updatePayload).not.toHaveProperty('assigned_agent_id')
  })

  it('still hands the chat over when the handover message fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    h.engineSendText.mockRejectedValue(new Error('Meta is down'))
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls.map((c) => c.name)).toEqual(['hand_over_lead'])
    error.mockRestore()
  })

  it('pauses the agent, leaves a note and tells the customer', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ text: READY_MADE_HANDOFF_MESSAGE }),
    )
    expect(h.state.rpcCalls.map((c) => c.name)).toEqual(['hand_over_lead'])
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain(
      'AI agent handed off',
    )
  })

  it('leaves it to the database who gets the chat, with the chosen person as a fallback', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toEqual([
      {
        name: 'hand_over_lead',
        args: { p_contact_id: 'contact-1', p_conversation_id: 'conv-1', p_fallback: 'agent-7' },
      },
    ])
    expect(h.state.updatePayload).not.toHaveProperty('assigned_agent_id')
  })
})

describe('dispatchInboundToAiReply — taking a chat back', () => {
  const paused = {
    assigned_agent_id: 'agent-9',
    ai_autoreply_disabled: true,
    ai_reply_count: 3,
    ai_paused_at: '2026-01-01T00:00:00Z',
  }

  it('answers again, with a fresh count, once the team has been quiet long enough', async () => {
    h.state.conv = paused
    h.takeBackIfQuiet.mockResolvedValue(true)
    h.loadAiConfig.mockResolvedValue(aiConfig({ resumeAfterHours: 6 }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.takeBackIfQuiet).toHaveBeenCalledWith(
      expect.anything(),
      'conv-1',
      '2026-01-01T00:00:00Z',
      6,
    )
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello!' }))
  })

  it('never takes a chat from the person it was assigned to', async () => {
    h.state.conv = { ...paused, ai_autoreply_disabled: false }
    h.takeBackIfQuiet.mockResolvedValue(true)
    await dispatchInboundToAiReply(ARGS)
    expect(h.takeBackIfQuiet).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('replies instead of handing over when the count started again', async () => {
    h.state.conv = { assigned_agent_id: null, ai_autoreply_disabled: false, ai_reply_count: 3 }
    h.currentReplyCount.mockResolvedValue(0)
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello!' }))
  })
})

describe('dispatchInboundToAiReply — when the provider fails', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.generateReply.mockRejectedValue(new Error('down'))
  })

  it('tells the customer and the team, and stays on', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ text: READY_MADE_HANDOFF_MESSAGE }),
    )
    expect(h.notifyTeam).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'ai_failed', conversationId: 'conv-1' }),
    )
    // Not paused; only the promise is kept.
    expect(h.state.updates.map((u) => u.payload)).toEqual([{ team_promised_at: expect.any(String) }])
  })

  it('does not tell the customer the same thing twice in a row', async () => {
    h.buildConversationContext.mockResolvedValue([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: READY_MADE_HANDOFF_MESSAGE },
      { role: 'user', content: 'hello?' },
    ])
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.notifyTeam).toHaveBeenCalledTimes(1)
  })

  it('says nothing when a person took over in the meantime', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('leaves it to the run of a newer message', async () => {
    h.state.latestInbound = [{ message_id: 'wamid.inbound-2' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.notifyTeam).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — handover notification', () => {
  beforeEach(() => {
    h.generateReply.mockResolvedValue({ text: '', handoff: true, unanswered: [] })
  })

  it('notifies the owners and admins when nobody gets it', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.notifyTeam).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'ai_handover', userId: null }),
    )
  })

  it.each([
    ['a person got it', { user: 'agent-9', waits: false }],
    ['it waits for the morning', { user: null, waits: true }],
  ])('stays quiet when %s', async (_name, result) => {
    h.state.handOver = result
    await dispatchInboundToAiReply(ARGS)
    expect(h.notifyTeam).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — photos, voice notes and taps', () => {
  const asked = [
    { role: 'user', content: '[Voice note]' },
    { role: 'assistant', content: 'Please write it.' },
    { role: 'user', content: '[Photo]' },
  ]

  it('asks the customer to write only once', async () => {
    h.buildConversationContext.mockResolvedValue(asked)
    h.lastAiMessageAt.mockResolvedValue(new Date().toISOString())
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
  })

  it('asks again when that was a while ago', async () => {
    h.buildConversationContext.mockResolvedValue(asked)
    h.lastAiMessageAt.mockResolvedValue(new Date(Date.now() - 2 * 3_600_000).toISOString())
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('shows the model the broadcast a tap answers', async () => {
    h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'Yes, interested' }])
    h.broadcastTextFor.mockResolvedValue('Free site visit this week?')
    await dispatchInboundToAiReply({ ...ARGS, repliedToMessageId: 'wamid.BROADCAST1' })
    expect(h.generateReply.mock.calls[0][0].messages).toEqual([
      { role: 'assistant', content: 'Free site visit this week?' },
      { role: 'user', content: 'Yes, interested' },
    ])
  })
})

describe('dispatchInboundToAiReply — greeting', () => {
  const prompt = () => h.generateReply.mock.calls[0][0].systemPrompt as string

  it('lets the opening message through in a new chat only', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ systemPrompt: 'HIGHEST PRIORITY: greet.' }))
    await dispatchInboundToAiReply(ARGS)
    expect(prompt()).toContain('This is the first message of the business')

    h.generateReply.mockClear()
    h.buildConversationContext.mockResolvedValue([
      { role: 'assistant', content: 'Welcome' },
      { role: 'user', content: 'hi' },
    ])
    await dispatchInboundToAiReply(ARGS)
    expect(prompt()).toContain('This chat is already running')
    expect(prompt()).toContain('greet back in a word or two')
    // After the account's instructions, so it has the last word.
    expect(prompt().indexOf('This chat is already running')).toBeGreaterThan(
      prompt().indexOf('HIGHEST PRIORITY'),
    )
  })
})

describe('dispatchInboundToAiReply — reading the chat right', () => {
  it('leaves the answer to the newest of several quick messages', async () => {
    h.state.latestInbound = [{ message_id: 'wamid.inbound-2' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('ends the chat on the customer, also when our reply was stored after them', async () => {
    h.buildConversationContext.mockResolvedValue([
      { role: 'user', content: 'How do I earn?' },
      { role: 'user', content: 'Who will give me money?' },
      { role: 'assistant', content: 'You earn per referral.' },
    ])
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply.mock.calls[0][0].messages).toEqual([
      { role: 'user', content: 'How do I earn?' },
      { role: 'assistant', content: 'You earn per referral.' },
      { role: 'user', content: 'Who will give me money?' },
    ])
  })

  it('sends nothing, and hands nothing over, when no answer is needed', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: false, silent: true, unanswered: [] })
    h.state.latestInbound = [{ message_id: ARGS.inboundMessageId, created_at: '2026-12-27T10:00:00+00:00' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toEqual({ nothing_to_answer_at: '2026-12-27T10:00:00+00:00' })
    expect(h.markLeadStage).toHaveBeenCalledTimes(1)
  })

  it('offers silence only in a running chat', async () => {
    // The limit per account and minute counts across this file.
    const other = { ...ARGS, accountId: 'acct-2' }
    await dispatchInboundToAiReply(other)
    h.buildConversationContext.mockResolvedValue([
      { role: 'assistant', content: 'Hello!' },
      { role: 'user', content: 'ok' },
    ])
    await dispatchInboundToAiReply(other)
    const [first, running] = h.generateReply.mock.calls.map((c) => c[0].systemPrompt)
    expect(first).not.toContain('[[NO_REPLY]]')
    expect(running).toContain('[[NO_REPLY]]')
  })
})
