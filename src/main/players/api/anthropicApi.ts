// A Claude model reached through the Anthropic API.
//
// The API keeps nothing between calls, so a conversation is the list of messages this file
// holds and sends again each turn. Replies are appended exactly as they came, thinking blocks
// included: the newer models check that their own thinking comes back unchanged.

import Anthropic from '@anthropic-ai/sdk'
import type { Usage } from '@shared/types'
import {
  ProviderError,
  RateLimitError,
  type LlmBackend,
  type LlmReply,
  type LlmSession,
  type OnThinking,
  type SessionOptions
} from '../types'
import { costOf, type PriceRow } from './pricing'

/** Just the part of the SDK client this file uses, so a test can stand in for it. */
export type AnthropicLike = Pick<Anthropic, 'messages'>

export interface AnthropicApiOptions {
  model: string
  effort?: string
  client: AnthropicLike
  prices?: PriceRow[]
}

/**
 * Claude 4.5 and older take a thinking budget instead of adaptive thinking, and no effort
 * setting. The first Claude 4 models are named with a date and no minor version, such as
 * `claude-opus-4-20250514`.
 */
export function isPreAdaptive(model: string): boolean {
  return /claude-(?:haiku|sonnet|opus)-4-5|claude-(?:opus|sonnet)-4-(?:[01]\b|\d{8})|claude-3/.test(
    model
  )
}

function retryAfterMs(error: InstanceType<typeof Anthropic.APIError>): number | undefined {
  const value = error.headers?.get?.('retry-after')
  const seconds = value ? Number(value) : NaN
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

/** Turns the SDK's errors into the three kinds the game runner knows. */
export function translateAnthropicError(error: unknown): unknown {
  if (error instanceof Anthropic.APIUserAbortError) {
    const aborted = new Error('The request was aborted')
    aborted.name = 'AbortError'
    return aborted
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new RateLimitError('The Anthropic API rate limit was reached', retryAfterMs(error))
  }
  if (error instanceof Anthropic.AuthenticationError) {
    return new ProviderError('The Anthropic API key was refused.')
  }
  if (error instanceof Anthropic.APIError) {
    // 529 is "overloaded": the same remedy as a rate limit, wait and ask again.
    if (error.status === 529) {
      return new RateLimitError('The Anthropic API is overloaded', retryAfterMs(error))
    }
    return new ProviderError(
      `The Anthropic API refused the request (${error.status ?? 'no status'}): ${error.message}`
    )
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new ProviderError('The Anthropic API could not be reached.')
  }
  return error
}

class AnthropicSession implements LlmSession {
  constructor(
    private readonly backend: AnthropicApiBackend,
    private readonly options: SessionOptions,
    private readonly messages: Anthropic.MessageParam[] = []
  ) {}

  fork(): LlmSession {
    return new AnthropicSession(this.backend, this.options, [...this.messages])
  }

  async send(message: string, signal?: AbortSignal, onThinking?: OnThinking): Promise<LlmReply> {
    const { model, effort, client, prices } = this.backend.options
    const outgoing: Anthropic.MessageParam[] = [
      ...this.messages,
      { role: 'user', content: message }
    ]
    const adaptive = !isPreAdaptive(model)
    const started = Date.now()

    let reply: Anthropic.Message
    try {
      // Streamed, because a long think at a high effort can outlast a plain request's timeout.
      const stream = client.messages.stream(
        {
          model,
          max_tokens: 32000,
          system: this.options.system,
          messages: outgoing,
          // A game's conversation only ever grows, so the part already sent can be cached.
          ...(this.options.persist ? { cache_control: { type: 'ephemeral' as const } } : {}),
          ...(adaptive
            ? { thinking: { type: 'adaptive' as const, display: 'summarized' as const } }
            : {}),
          ...(adaptive && effort
            ? { output_config: { effort: effort as Anthropic.OutputConfig['effort'] } }
            : {})
        },
        { signal }
      )
      // The summary of its thinking, as it is written.
      if (onThinking) stream.on('thinking', (piece) => onThinking(piece))
      reply = await stream.finalMessage()
    } catch (error) {
      throw translateAnthropicError(error)
    }

    if (reply.stop_reason === 'refusal') {
      // No fallback model is configured on purpose: another model would be playing the move.
      throw new ProviderError(
        `The model declined the request${reply.stop_details?.category ? ` (${reply.stop_details.category})` : ''}.`
      )
    }

    let text = ''
    let thinking = ''
    for (const block of reply.content) {
      if (block.type === 'text') text += block.text
      else if (block.type === 'thinking' && block.thinking) thinking += block.thinking
    }

    this.messages.push(
      { role: 'user', content: message },
      { role: 'assistant', content: reply.content }
    )

    const u = reply.usage
    const cacheRead = u.cache_read_input_tokens ?? 0
    const cacheWrite = u.cache_creation_input_tokens ?? 0
    const usage: Usage = {
      inputTokens: u.input_tokens + cacheRead + cacheWrite,
      outputTokens: u.output_tokens,
      cachedInputTokens: cacheRead
    }
    return {
      text,
      reasoningSummary: thinking || undefined,
      usage,
      costUsd: costOf(
        model,
        { input: u.input_tokens, output: u.output_tokens, cachedInput: cacheRead, cacheWrite },
        prices
      ),
      durationMs: Date.now() - started
    }
  }
}

export class AnthropicApiBackend implements LlmBackend {
  constructor(readonly options: AnthropicApiOptions) {}

  openSession(options: SessionOptions): LlmSession {
    return new AnthropicSession(this, options)
  }
}

export function anthropicClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey })
}
