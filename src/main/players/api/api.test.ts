import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { describe, expect, it } from 'vitest'
import { ProviderError, RateLimitError } from '../types'
import {
  AnthropicApiBackend,
  isPreAdaptive,
  translateAnthropicError,
  type AnthropicLike
} from './anthropicApi'
import {
  OpenAiApiBackend,
  takesReasoning,
  translateOpenAiError,
  type OpenAiLike
} from './openaiApi'
import { KEY_VARIABLES, hasKey, readKey } from './keys'
import { costOf, priceFor } from './pricing'

describe('pricing', () => {
  it('picks the longest matching model name', () => {
    expect(priceFor('claude-opus-5-5')?.input).toBe(4)
    expect(priceFor('claude-opus-5')?.input).toBe(5)
    expect(priceFor('gpt-6-astra-healthcare')?.input).toBe(10)
    expect(priceFor('some-unknown-model')).toBeNull()
  })

  it('charges cached and written tokens at their own rates', () => {
    // Haiku 5.5: $0.10 in, $0.50 out, cache read a tenth of input, cache write 1.25 times it.
    const cost = costOf('claude-haiku-5-5', {
      input: 1_000_000,
      output: 1_000_000,
      cachedInput: 1_000_000,
      cacheWrite: 1_000_000
    })
    expect(cost).toBeCloseTo(0.1 + 0.5 + 0.01 + 0.125)
  })

  it('has no cost for a model with no price', () => {
    expect(costOf('some-unknown-model', { input: 10, output: 10 })).toBeUndefined()
  })
})

describe('keys', () => {
  const none = (): null => null

  it('reads a key from the environment, whatever the case of its name', () => {
    expect(readKey('anthropic', { env: { [KEY_VARIABLES.anthropic]: ' abc ' }, saved: none })).toBe(
      'abc'
    )
    expect(readKey('openai', { env: { AI_CHESS_CODEX_API_KEY: 'xyz' }, saved: none })).toBe('xyz')
  })

  it('falls back to the saved user variable', () => {
    const saved = (name: string): string | null =>
      name === KEY_VARIABLES.openai ? 'from-registry' : null
    expect(readKey('openai', { env: {}, saved })).toBe('from-registry')
    expect(hasKey('anthropic', { env: {}, saved })).toBe(false)
  })
})

function anthropicMessage(text: string): Anthropic.Message {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    stop_reason: 'end_turn',
    stop_sequence: null,
    content: [
      { type: 'thinking', thinking: 'e4 takes the centre.', signature: 'sig' },
      { type: 'text', text, citations: null }
    ],
    usage: {
      input_tokens: 50,
      output_tokens: 5,
      cache_read_input_tokens: 200,
      cache_creation_input_tokens: 0
    }
  } as unknown as Anthropic.Message
}

function fakeAnthropic(replies: (Anthropic.Message | Error)[]): {
  client: AnthropicLike
  requests: Record<string, unknown>[]
} {
  const requests: Record<string, unknown>[] = []
  const client = {
    messages: {
      stream: (params: Record<string, unknown>) => {
        // The backend sends a fresh array each call; copy what it holds now.
        requests.push({ ...params, messages: [...(params.messages as unknown[])] })
        return {
          finalMessage: async () => {
            const next = replies.shift()
            if (!next) throw new Error('no more replies')
            if (next instanceof Error) throw next
            return next
          }
        }
      }
    }
  } as unknown as AnthropicLike
  return { client, requests }
}

describe('the Anthropic API', () => {
  it('sends the system prompt, the effort and adaptive thinking, and reads the reply', async () => {
    const { client, requests } = fakeAnthropic([anthropicMessage('MOVE: e4')])
    const backend = new AnthropicApiBackend({ model: 'claude-haiku-5-5', effort: 'low', client })
    const reply = await backend
      .openSession({ system: 'You play chess.', persist: true })
      .send('Your move.')

    expect(requests[0]).toMatchObject({
      model: 'claude-haiku-5-5',
      system: 'You play chess.',
      output_config: { effort: 'low' },
      thinking: { type: 'adaptive', display: 'summarized' },
      cache_control: { type: 'ephemeral' },
      messages: [{ role: 'user', content: 'Your move.' }]
    })
    expect(reply.text).toBe('MOVE: e4')
    expect(reply.reasoningSummary).toBe('e4 takes the centre.')
    expect(reply.usage).toEqual({ inputTokens: 250, outputTokens: 5, cachedInputTokens: 200 })
    // 50 in at $0.10, 5 out at $0.50, 200 cached at $0.01, all per million.
    expect(reply.costUsd).toBeCloseTo((50 * 0.1 + 5 * 0.5 + 200 * 0.01) / 1e6)
  })

  it('passes on its thinking as it is written, and keeps the conversation as before', async () => {
    const message = anthropicMessage('MOVE: e4')
    const listeners: ((piece: string) => void)[] = []
    const requests: Record<string, unknown>[] = []
    const client = {
      messages: {
        stream: (params: Record<string, unknown>) => {
          requests.push({ ...params, messages: [...(params.messages as unknown[])] })
          return {
            on: (event: string, listener: (piece: string) => void) => {
              if (event === 'thinking') listeners.push(listener)
            },
            finalMessage: async () => {
              for (const piece of ['e4 takes', ' the centre.']) for (const l of listeners) l(piece)
              return message
            }
          }
        }
      }
    } as unknown as AnthropicLike
    const session = new AnthropicApiBackend({ model: 'claude-haiku-5-5', client }).openSession({
      system: 's',
      persist: true
    })
    const said: string[] = []
    const reply = await session.send('one', undefined, (text) => said.push(text))
    expect(said).toEqual(['e4 takes', ' the centre.'])
    expect(reply.reasoningSummary).toBe('e4 takes the centre.')
    await session.send('two', undefined, () => undefined)
    // The thinking block goes back whole, signature and all.
    const sent = requests[1].messages as Anthropic.MessageParam[]
    expect(sent[1].content).toEqual(message.content)
  })

  it('sends the whole conversation back each turn, the model’s reply unchanged', async () => {
    const first = anthropicMessage('MOVE: e4')
    const { client, requests } = fakeAnthropic([first, anthropicMessage('MOVE: Nf3')])
    const session = new AnthropicApiBackend({ model: 'claude-haiku-5-5', client }).openSession({
      system: 's',
      persist: true
    })
    await session.send('one')
    await session.send('two')
    const sent = requests[1].messages as Anthropic.MessageParam[]
    expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(sent[1].content).toBe(first.content)
  })

  it('forks by copying the conversation, leaving the original as it was', async () => {
    const { client, requests } = fakeAnthropic([
      anthropicMessage('MOVE: e4'),
      anthropicMessage('Because.'),
      anthropicMessage('MOVE: Nf3')
    ])
    const session = new AnthropicApiBackend({ model: 'claude-haiku-5-5', client }).openSession({
      system: 's',
      persist: true
    })
    await session.send('one')
    await session.fork().send('why?')
    await session.send('two')
    expect((requests[1].messages as unknown[]).length).toBe(3)
    expect((requests[2].messages as { content: unknown }[]).map((m) => m.content)).not.toContain(
      'why?'
    )
  })

  it('leaves thinking and effort out for the older models that refuse them', async () => {
    const { client, requests } = fakeAnthropic([anthropicMessage('MOVE: e4')])
    await new AnthropicApiBackend({ model: 'claude-haiku-4-5-20251001', effort: 'low', client })
      .openSession({ system: 's', persist: false })
      .send('one')
    expect(requests[0]).not.toHaveProperty('thinking')
    expect(requests[0]).not.toHaveProperty('output_config')
    expect(requests[0]).not.toHaveProperty('cache_control')
    expect(isPreAdaptive('claude-opus-4-6')).toBe(false)
    // The first Claude 4 models are named with a date and no minor version.
    expect(isPreAdaptive('claude-opus-4-20250514')).toBe(true)
    expect(isPreAdaptive('claude-sonnet-4-20250514')).toBe(true)
    expect(isPreAdaptive('claude-opus-4-1-20250805')).toBe(true)
    expect(isPreAdaptive('claude-opus-4-8')).toBe(false)
    expect(isPreAdaptive('claude-haiku-5-5')).toBe(false)
  })

  it('stops, without another model stepping in, when the model declines', async () => {
    const declined = { ...anthropicMessage(''), stop_reason: 'refusal' } as Anthropic.Message
    const { client } = fakeAnthropic([declined])
    const send = new AnthropicApiBackend({ model: 'claude-fable-5-2', client })
      .openSession({ system: 's', persist: false })
      .send('one')
    await expect(send).rejects.toThrow(/declined/)
  })

  it('turns the SDK’s errors into the kinds the game knows', () => {
    const headers = new Headers({ 'retry-after': '30' })
    const limit = translateAnthropicError(
      new Anthropic.RateLimitError(429, undefined, 'slow', headers)
    )
    expect(limit).toBeInstanceOf(RateLimitError)
    expect((limit as RateLimitError).retryAfterMs).toBe(30_000)
    expect(
      translateAnthropicError(
        new Anthropic.AuthenticationError(401, undefined, 'no', new Headers())
      )
    ).toBeInstanceOf(ProviderError)
    expect(translateAnthropicError(new Anthropic.APIUserAbortError())).toMatchObject({
      name: 'AbortError'
    })
  })
})

function openAiResponse(id: string, text: string): OpenAI.Responses.Response {
  return {
    id,
    status: 'completed',
    error: null,
    output_text: text,
    output: [
      {
        type: 'reasoning',
        id: 'rs_1',
        summary: [{ type: 'summary_text', text: 'Develop a knight.' }]
      },
      { type: 'message', id: 'm_1', role: 'assistant', status: 'completed', content: [] }
    ],
    usage: {
      input_tokens: 100,
      output_tokens: 20,
      total_tokens: 120,
      input_tokens_details: { cached_tokens: 40 },
      output_tokens_details: { reasoning_tokens: 12 }
    }
  } as unknown as OpenAI.Responses.Response
}

function fakeOpenAi(replies: (OpenAI.Responses.Response | Error)[]): {
  client: OpenAiLike
  requests: Record<string, unknown>[]
} {
  const requests: Record<string, unknown>[] = []
  const client = {
    responses: {
      create: async (params: Record<string, unknown>) => {
        requests.push(params)
        const next = replies.shift()
        if (!next) throw new Error('no more replies')
        if (next instanceof Error) throw next
        return next
      }
    }
  } as unknown as OpenAiLike
  return { client, requests }
}

describe('the OpenAI API', () => {
  it('sends instructions and effort, and reads the reply, its summary and its cost', async () => {
    const { client, requests } = fakeOpenAi([openAiResponse('resp_1', 'MOVE: Nf3')])
    const reply = await new OpenAiApiBackend({ model: 'gpt-6-luna', effort: 'low', client })
      .openSession({ system: 'You play chess.', persist: true })
      .send('Your move.')
    expect(requests[0]).toMatchObject({
      model: 'gpt-6-luna',
      instructions: 'You play chess.',
      input: 'Your move.',
      store: true,
      reasoning: { effort: 'low', summary: 'auto' }
    })
    expect(requests[0]).not.toHaveProperty('previous_response_id')
    expect(reply).toMatchObject({
      text: 'MOVE: Nf3',
      reasoningSummary: 'Develop a knight.',
      usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 40, reasoningTokens: 12 }
    })
    // 60 uncached in at $0.10, 40 cached at $0.01, 20 out at $0.50, per million.
    expect(reply.costUsd).toBeCloseTo((60 * 0.1 + 40 * 0.01 + 20 * 0.5) / 1e6)
  })

  it('continues from the previous reply, and a fork continues from the same one', async () => {
    const { client, requests } = fakeOpenAi([
      openAiResponse('resp_1', 'a'),
      openAiResponse('resp_2', 'b'),
      openAiResponse('resp_3', 'c')
    ])
    const session = new OpenAiApiBackend({ model: 'gpt-6-luna', client }).openSession({
      system: 's',
      persist: true
    })
    await session.send('one')
    const copy = session.fork()
    await session.send('two')
    await copy.send('aside')
    expect(requests[1].previous_response_id).toBe('resp_1')
    expect(requests[2].previous_response_id).toBe('resp_1')
    expect(requests[1].instructions).toBe('s')
  })

  describe('as it thinks', () => {
    type Event = Record<string, unknown>
    /** A response made as the API makes one: its text only in its parts. */
    const whole = (over: Event = {}): Event => ({
      ...openAiResponse('resp_9', 'MOVE: Nf3'),
      output_text: undefined,
      output: [
        { type: 'reasoning', summary: [{ type: 'summary_text', text: 'The centre.' }] },
        { type: 'message', content: [{ type: 'output_text', text: 'MOVE: Nf3' }] }
      ],
      ...over
    })
    const delta = (text: string, part: number): Event => ({
      type: 'response.reasoning_summary_text.delta',
      output_index: 0,
      summary_index: part,
      delta: text
    })
    const client = (
      answers: (Event[] | Error)[]
    ): { client: OpenAiLike; requests: Record<string, unknown>[] } => {
      const requests: Record<string, unknown>[] = []
      return {
        requests,
        client: {
          responses: {
            create: async (params: Record<string, unknown>) => {
              requests.push(params)
              const next = answers.shift()!
              if (next instanceof Error) throw next
              return (async function* () {
                yield* next
              })()
            }
          }
        } as unknown as OpenAiLike
      }
    }

    it('passes on the summary, part by part, and reads the whole reply', async () => {
      const { client: c, requests } = client([
        [
          delta('The ', 0),
          delta('centre.', 0),
          delta('The knights.', 1),
          { type: 'response.completed', response: whole() }
        ],
        [{ type: 'response.completed', response: whole() }]
      ])
      const said: string[] = []
      const session = new OpenAiApiBackend({
        model: 'gpt-6-luna',
        effort: 'low',
        client: c
      }).openSession({ system: 's', persist: true })
      const reply = await session.send('one', undefined, (text) => said.push(text))
      expect(said.join('')).toBe('The centre.\nThe knights.')
      expect(reply).toMatchObject({ text: 'MOVE: Nf3', reasoningSummary: 'The centre.' })
      expect(requests[0]).toMatchObject({ stream: true })
      // The next message carries on from it.
      await session.send('two', undefined, () => undefined)
      expect(requests[1]).toMatchObject({ previous_response_id: 'resp_9' })
    })

    it('asks again without summaries when the API refuses them', async () => {
      const refused = new OpenAI.BadRequestError(
        400,
        { message: 'Your organization must be verified to generate reasoning summaries.' },
        'Your organization must be verified to generate reasoning summaries.',
        new Headers()
      )
      const { client: c, requests } = client([
        refused,
        [{ type: 'response.completed', response: whole() }]
      ])
      const reply = await new OpenAiApiBackend({ model: 'gpt-6-luna', effort: 'low', client: c })
        .openSession({ system: 's', persist: false })
        .send('one', undefined, () => undefined)
      expect(reply.text).toBe('MOVE: Nf3')
      expect(requests[0]).toMatchObject({ reasoning: { summary: 'auto' } })
      expect(requests[1].reasoning).toEqual({ effort: 'low' })
    })

    it('is cut short without an answer, and says when an answer never became whole', async () => {
      const stop = new AbortController()
      const { client: c } = client([[delta('The ', 0)], [delta('The ', 0)]])
      const session = new OpenAiApiBackend({ model: 'gpt-6-luna', client: c }).openSession({
        system: 's',
        persist: false
      })
      await expect(session.send('one', stop.signal, () => stop.abort())).rejects.toMatchObject({
        name: 'AbortError'
      })
      await expect(session.send('one', undefined, () => undefined)).rejects.toThrow(
        'before it was whole'
      )
    })
  })

  it('asks once more without reasoning summaries if the API refuses them, then stops asking', async () => {
    const refused = new OpenAI.BadRequestError(
      400,
      undefined,
      'reasoning.summary is not available',
      new Headers()
    )
    const { client, requests } = fakeOpenAi([
      refused,
      openAiResponse('r1', 'a'),
      openAiResponse('r2', 'b')
    ])
    const backend = new OpenAiApiBackend({ model: 'gpt-6-luna', effort: 'low', client })
    await backend.openSession({ system: 's', persist: false }).send('one')
    await backend.openSession({ system: 's', persist: false }).send('two')
    expect(requests).toHaveLength(3)
    expect(requests[1].reasoning).toEqual({ effort: 'low' })
    expect(requests[2].reasoning).toEqual({ effort: 'low' })
    expect(requests[1].store).toBe(false)
  })

  it('sends no reasoning setting to the models that do not reason', async () => {
    const { client, requests } = fakeOpenAi([openAiResponse('r1', 'a')])
    await new OpenAiApiBackend({ model: 'gpt-4.1-mini', effort: 'low', client })
      .openSession({ system: 's', persist: false })
      .send('one')
    expect(requests[0]).not.toHaveProperty('reasoning')
    expect(takesReasoning('gpt-6-sol')).toBe(true)
  })

  it('turns the SDK’s errors into the kinds the game knows', () => {
    const headers = new Headers({ 'retry-after': '12' })
    const limit = translateOpenAiError(new OpenAI.RateLimitError(429, undefined, 'slow', headers))
    expect(limit).toBeInstanceOf(RateLimitError)
    expect((limit as RateLimitError).retryAfterMs).toBe(12_000)
    const broke = translateOpenAiError(
      new OpenAI.RateLimitError(429, { code: 'insufficient_quota' }, 'no credit', new Headers())
    )
    expect(broke).toBeInstanceOf(ProviderError)
    expect(translateOpenAiError(new OpenAI.APIUserAbortError())).toMatchObject({
      name: 'AbortError'
    })
  })
})

describe('the built-in OpenAI prices', () => {
  // Input, output and cached input for a million tokens, as the pricing page listed them.
  const listed: [string, number, number, number][] = [
    ['gpt-6.2-astra', 8, 40, 0.4],
    ['gpt-6.2-sol', 2, 10, 0.1],
    ['gpt-6.1-sol', 2, 10, 0.1],
    ['gpt-6.1-terra', 1, 5, 0.05],
    ['gpt-6-astra', 10, 50, 1],
    ['gpt-6-luna', 0.1, 0.5, 0.01],
    ['gpt-6-sol', 2, 10, 0.2],
    ['gpt-6-cyber', 20, 100, 2],
    ['gpt-6-rosalind', 10, 50, 1],
    ['gpt-5.6-sol', 4, 20, 0.4],
    ['gpt-5.6-terra', 2, 12, 0.2],
    ['gpt-5.6-luna', 0.2, 1.2, 0.02],
    ['gpt-5.6-cyber', 12.5, 75, 1.25],
    ['gpt-5.5', 5, 30, 0.5],
    ['gpt-5.5-pro', 30, 180, 30],
    ['gpt-5.5-cyber-preview', 12.5, 75, 1.25],
    ['gpt-5.4', 2.5, 15, 0.25],
    ['gpt-5.4-pro', 30, 180, 30],
    ['gpt-5.4-mini', 0.75, 4.5, 0.075],
    ['gpt-5.4-nano', 0.2, 1.25, 0.02],
    ['gpt-5.3-codex', 1.75, 14, 0.175],
    ['gpt-5.2', 1.75, 14, 0.175],
    ['gpt-5.2-pro', 21, 168, 21],
    ['gpt-5.1', 1.25, 10, 0.125],
    ['gpt-5', 1.25, 10, 0.125],
    ['gpt-5-pro', 15, 120, 15],
    ['gpt-5-mini', 0.25, 2, 0.025],
    ['gpt-5-nano', 0.05, 0.4, 0.005],
    ['gpt-4.1', 2, 8, 0.5],
    ['gpt-4.1-mini', 0.4, 1.6, 0.1],
    ['gpt-4o', 2.5, 10, 1.25],
    ['gpt-4o-mini', 0.15, 0.6, 0.075],
    ['o3', 2, 8, 0.5],
    ['o3-pro', 20, 80, 20]
  ]

  it('give every listed model its own figures, however short a family id beside it is', () => {
    for (const [model, input, output, cachedInput] of listed) {
      expect(priceFor(model), model).toEqual({ input, output, cachedInput })
    }
  })

  it('price a dated version as the model it is a version of', () => {
    expect(priceFor('gpt-5-2025-08-07')).toEqual(priceFor('gpt-5'))
    expect(priceFor('gpt-5.4-mini-2026-03-17')).toEqual(priceFor('gpt-5.4-mini'))
    expect(priceFor('gpt-6.2-sol-healthcare')).toEqual(priceFor('gpt-6.2-sol'))
  })

  it('charge the full input price for cached input where no cached rate is listed', () => {
    expect(costOf('gpt-5.5-pro', { input: 0, output: 0, cachedInput: 1_000_000 })).toBe(30)
  })
})
