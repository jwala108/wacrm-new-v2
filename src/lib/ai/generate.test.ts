import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/webhooks/pinned-fetch', () => ({
  pinnedFetch: (url: string, init: RequestInit) => globalThis.fetch(url, init),
  isBlockedDestinationError: () => false,
}))
import {
  generateFreshReply,
  generateReply,
  generateReplyWithRetry,
  missesItsLink,
  parseGeneration,
  repeatsEarlierReply,
} from './generate'
import { AiError, type AiConfig } from './types'

function config(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai',
    model: 'gpt-test',
    apiKey: 'sk-test',
    baseUrl: null,
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: false,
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

function okResponse(json: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => json,
  } as unknown as Response
}

function errResponse(status: number, json: unknown): Response {
  return {
    ok: false,
    status,
    json: async () => json,
  } as unknown as Response
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

describe('parseGeneration', () => {
  it('returns text with no handoff', () => {
    expect(parseGeneration('Hello there')).toEqual({
      text: 'Hello there',
      handoff: false,
      silent: false,
      unanswered: [],
      usage: null,
    })
  })

  it('detects + strips the handoff sentinel', () => {
    expect(parseGeneration('[[HANDOFF]]')).toEqual({
      text: '',
      handoff: true,
      silent: false,
      unanswered: [],
      usage: null,
    })
    expect(parseGeneration('Let me get a human [[HANDOFF]]')).toEqual({
      text: 'Let me get a human',
      handoff: true,
      silent: false,
      unanswered: [],
      usage: null,
    })
  })

  it('passes usage straight through', () => {
    const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 }
    expect(parseGeneration('Hi', usage)).toEqual({
      text: 'Hi',
      handoff: false,
      silent: false,
      unanswered: [],
      usage,
    })
  })
})

describe('parseGeneration: unanswered questions', () => {
  it('takes the marker out of the text and keeps the question', () => {
    expect(
      parseGeneration('I will check and tell you.\n[[UNANSWERED: Is EMI available? | Rooftop solar]]'),
    ).toMatchObject({
      text: 'I will check and tell you.',
      handoff: false,
      silent: false,
      unanswered: [{ question: 'Is EMI available?', section: 'Rooftop solar' }],
    })
  })

  it('never shows the customer a marker that was cut off', () => {
    const out = parseGeneration('Let me check.\n[[UNANSWERED: Is EMI avail')
    expect(out.text).toBe('Let me check.')
    expect(out.unanswered).toEqual([{ question: 'Is EMI avail', section: null }])
  })

  it('ignores an empty marker', () => {
    expect(parseGeneration('Ok [[UNANSWERED: | x]]')).toMatchObject({ text: 'Ok', unanswered: [] })
  })
})

describe('generateReplyWithRetry', () => {
  const ARGS = { systemPrompt: 'sys', messages: [{ role: 'user' as const, content: 'Hi' }] }
  const good = () => okResponse({ choices: [{ message: { content: 'Hello' } }] })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('tries once more after a passing failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errResponse(503, {}))
      .mockResolvedValueOnce(good())
    vi.stubGlobal('fetch', fetchMock)
    const reply = generateReplyWithRetry({ config: config(), ...ARGS })
    await vi.runAllTimersAsync()
    expect((await reply).text).toBe('Hello')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry a wrong key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(errResponse(401, {}))
    vi.stubGlobal('fetch', fetchMock)
    await expect(generateReplyWithRetry({ config: config(), ...ARGS })).rejects.toMatchObject({
      code: 'invalid_key',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not start a second try without enough time left', async () => {
    const fetchMock = vi.fn().mockResolvedValue(errResponse(503, {}))
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      generateReplyWithRetry({ config: config(), ...ARGS }, 3_000),
    ).rejects.toBeInstanceOf(AiError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('generateReply — OpenAI', () => {
  it('calls the chat completions endpoint and returns the reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [{ message: { content: 'Sure — happy to help!' } }],
        usage: { prompt_tokens: 42, completion_tokens: 8, total_tokens: 50 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'openai' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(res).toEqual({
      text: 'Sure — happy to help!',
      handoff: false,
      silent: false,
      unanswered: [],
      usage: { promptTokens: 42, completionTokens: 8, totalTokens: 50 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.openai.com')
    expect(opts.headers.Authorization).toBe('Bearer sk-test')
  })

  it('maps a 401 to an invalid_key AiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(401, { error: { message: 'Incorrect API key' } }),
      ),
    )

    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid_key', status: 401 })
  })

  it('throws on an empty completion', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(okResponse({ choices: [{ message: { content: '' } }] })),
    )
    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toBeInstanceOf(AiError)
  })
})

describe('generateReply — Anthropic', () => {
  it('calls the messages endpoint with the version header and parses text blocks', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        content: [{ type: 'text', text: 'Hi there!' }],
        usage: { input_tokens: 30, output_tokens: 6 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'anthropic', apiKey: 'sk-ant-x' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hello' }],
    })

    // Anthropic reports input/output only — total is summed by normalizeUsage.
    expect(res).toEqual({
      text: 'Hi there!',
      handoff: false,
      silent: false,
      unanswered: [],
      usage: { promptTokens: 30, completionTokens: 6, totalTokens: 36 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.anthropic.com')
    expect(opts.headers['x-api-key']).toBe('sk-ant-x')
    expect(opts.headers['anthropic-version']).toBeTruthy()
  })

  it('detects handoff in the model output', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        okResponse({ content: [{ type: 'text', text: '[[HANDOFF]]' }] }),
      ),
    )
    const res = await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'I want to speak to a person' }],
    })
    expect(res.handoff).toBe(true)
    expect(res.text).toBe('')
  })

  it('drops a leading assistant turn so the payload starts on the customer', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse({ content: [{ type: 'text', text: 'ok' }] }))
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [
        { role: 'assistant', content: 'Welcome!' },
        { role: 'user', content: 'Hi' },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.messages[0].role).toBe('user')
    expect(body.messages).toHaveLength(1)
  })
})


describe('generateReply — OpenAI-compatible', () => {
  it('uses the configured endpoint and max_tokens', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Gateway reply' } }],
          usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await generateReply({
      config: config({
        provider: 'openai_compatible',
        model: 'llama-3.3-70b',
        baseUrl: 'https://8.8.8.8/v1/',
      }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(result).toEqual({
      text: 'Gateway reply',
      handoff: false,
      silent: false,
      unanswered: [],
      usage: { promptTokens: 12, completionTokens: 4, totalTokens: 16 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://8.8.8.8/v1/chat/completions')
    expect(opts.headers.Authorization).toBe('Bearer sk-test')
    expect(JSON.parse(opts.body).max_tokens).toBe(1024)
    expect(opts.redirect).toBe('manual')
  })

  it('blocks private hosts unless the operator explicitly allow-lists them', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const previous = process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
    delete process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
    try {
      await expect(
        generateReply({
          config: config({
            provider: 'openai_compatible',
            baseUrl: 'https://127.0.0.1:11434/v1',
          }),
          systemPrompt: 'sys',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      ).rejects.toMatchObject({ code: 'blocked_url', status: 400 })
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      if (previous === undefined) delete process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
      else process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS = previous
    }
  })

  it('allows an operator-approved private host', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Local reply' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const previous = process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
    process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS = '127.0.0.1'
    try {
      const result = await generateReply({
        config: config({
          provider: 'openai_compatible',
          model: 'llama3.2',
          baseUrl: 'http://127.0.0.1:11434/v1',
        }),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      })
      expect(result.text).toBe('Local reply')
      expect(fetchMock).toHaveBeenCalledOnce()
    } finally {
      if (previous === undefined) delete process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
      else process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS = previous
    }
  })

  it('does not follow redirects', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 302 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateReply({
        config: config({
          provider: 'openai_compatible',
          baseUrl: 'https://8.8.8.8/v1',
        }),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'provider_error' })

    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual')
  })
})

describe('repeated replies', () => {
  const OPENING =
    'Hello! How are you? We install solar panels for homes and shops. If you are interested I can tell you more. What is your name?'
  const chat = [
    { role: 'user' as const, content: 'hi' },
    { role: 'assistant' as const, content: OPENING },
    { role: 'user' as const, content: 'hi' },
  ]
  const answer = (content: string) =>
    okResponse({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    })
  const args = { config: config(), systemPrompt: 'P', messages: chat }

  it('spots the same message, also with small changes, but not a short one', () => {
    expect(repeatsEarlierReply(OPENING, chat)).toBe(true)
    expect(repeatsEarlierReply(`${OPENING.replace('Hello!', 'Hey,')} 😊`, chat)).toBe(true)
    expect(repeatsEarlierReply('Hello! How are you?', chat)).toBe(false)
    expect(
      repeatsEarlierReply('Good to hear from you. Is the roof for a home or a shop?', chat),
    ).toBe(false)
    // Sent in two messages.
    const cut = OPENING.indexOf(' ', OPENING.length / 2)
    expect(
      repeatsEarlierReply(OPENING, [
        { role: 'assistant', content: OPENING.slice(0, cut) },
        { role: 'assistant', content: OPENING.slice(cut + 1) },
      ]),
    ).toBe(true)
    // The customer's own words are no earlier reply.
    expect(repeatsEarlierReply(OPENING, [{ role: 'user', content: OPENING }])).toBe(false)
  })

  it('writes a repeated reply once more and counts both calls', async () => {
    const fetchMock = vi.mocked(globalThis.fetch)
    fetchMock.mockResolvedValueOnce(answer(OPENING)).mockResolvedValueOnce(answer('Home or shop?'))
    const res = await generateFreshReply(args)
    expect(res.text).toBe('Home or shop?')
    expect(res.usage?.totalTokens).toBe(24)
  })

  it('uses the first reply when writing it again fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = vi.mocked(globalThis.fetch)
    fetchMock.mockResolvedValueOnce(answer(OPENING)).mockResolvedValueOnce(errResponse(500, {}))
    expect((await generateFreshReply(args)).text).toBe(OPENING)
  })
})

describe('a link that was promised', () => {
  it('is missed only when the text hands one over without it', () => {
    expect(missesItsLink('Here is your joining link, the code fills in by itself.')).toBe(true)
    expect(missesItsLink('Yeh raha aapka joining link, register kar lijiye.')).toBe(true)
    expect(missesItsLink('यह रहा आपका लिंक')).toBe(true)
    expect(missesItsLink('Here is your link: https://example.com/a')).toBe(false)
    expect(missesItsLink('Shall I send you the link?')).toBe(false)
  })

  it('makes the reply be written once more', async () => {
    const say = (content: string) => okResponse({ choices: [{ message: { content } }] })
    vi.mocked(fetch)
      .mockResolvedValueOnce(say('Here is your joining link.'))
      .mockResolvedValueOnce(say('Here is your joining link: https://example.com/a'))
    const out = await generateFreshReply({
      config: config(),
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'yes' }],
    })
    expect(out.text).toContain('https://example.com/a')
  })
})

describe('no answer needed', () => {
  it('is silent only when nothing else was written', () => {
    expect(parseGeneration('[[NO_REPLY]]')).toMatchObject({ text: '', silent: true })
    expect(parseGeneration('Sure! [[NO_REPLY]]')).toMatchObject({ text: 'Sure!', silent: false })
    expect(parseGeneration('')).toMatchObject({ text: '', silent: false })
  })
})

describe('thinking', () => {
  beforeEach(() => {
    // No DNS here, so let these two hosts past the address check.
    vi.stubEnv(
      'AI_PROVIDER_ALLOWED_PRIVATE_HOSTS',
      'generativelanguage.googleapis.com,openrouter.ai',
    )
  })
  afterEach(() => vi.unstubAllEnvs())

  const bodyFor = async (baseUrl: string, model: string) => {
    vi.mocked(fetch).mockResolvedValue(okResponse({ choices: [{ message: { content: 'ok' } }] }))
    await generateReply({
      config: config({ provider: 'openai_compatible', baseUrl, model }),
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'hi' }],
    })
    return JSON.parse(vi.mocked(fetch).mock.lastCall![1]!.body as string)
  }

  it('is asked of Gemini, with room for it, and of nobody else', async () => {
    const gemini = await bodyFor(
      'https://generativelanguage.googleapis.com/v1beta/openai',
      'gemini-3.5-flash-lite',
    )
    expect(gemini).toMatchObject({ reasoning_effort: 'medium', max_tokens: 8192 })
    const viaRouter = await bodyFor(
      'https://openrouter.ai/api/v1',
      'google/gemini-3.5-flash-lite',
    )
    expect(viaRouter).toMatchObject({ reasoning_effort: 'medium', max_tokens: 8192 })
    const other = await bodyFor('https://openrouter.ai/api/v1', 'some/model')
    expect(other).not.toHaveProperty('reasoning_effort')
    expect(other.max_tokens).toBe(1024)
  })
})

describe('closing messages', () => {
  const run = (said: string, reply: string) => {
    vi.mocked(fetch).mockClear()
    vi.mocked(fetch).mockResolvedValue(okResponse({ choices: [{ message: { content: reply } }] }))
    return generateFreshReply({
      config: config(),
      systemPrompt: 's',
      messages: [
        { role: 'assistant', content: 'Open the refer section in the app.' },
        { role: 'user', content: said },
      ],
    })
  }

  it('does not even ask the model about an emoji', async () => {
    expect(await run('🫩', 'Not sure?')).toMatchObject({ silent: true, text: '' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends a short answer to "ok" and drops a long one', async () => {
    expect(await run('ok', 'Theek hai')).toMatchObject({ silent: false, text: 'Theek hai' })
    expect(await run('ok', 'Write anytime if you need help with anything else.')).toMatchObject({
      silent: true,
      text: '',
    })
    expect(await run('ok', '[[HANDOFF]]')).toMatchObject({ handoff: true })
  })
})
