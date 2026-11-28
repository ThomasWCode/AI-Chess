// A GPT model reached through the OpenAI Responses API.
//
// OpenAI keeps each response, so a conversation is carried by the id of the last reply. Two
// replies can follow the same one, which is all a fork is.

import OpenAI from 'openai'
import type { Usage } from '@shared/types'
import {
  ProviderError,
  RateLimitError,
  type LlmBackend,
  type LlmReply,
  type LlmSession,
  type SessionOptions
} from '../types'
import { costOf, type PriceRow } from './pricing'

/** Just the part of the SDK client this file uses, so a test can stand in for it. */
export type OpenAiLike = Pick<OpenAI, 'responses'>

export interface OpenAiApiOptions {
  model: string
  effort?: string
  client: OpenAiLike
  prices?: PriceRow[]
}

/** The GPT-4 families do not reason, and refuse the setting. */
export function takesReasoning(model: string): boolean {
  return !/^gpt-4|^gpt-3|^chatgpt/.test(model)
}

function retryAfterMs(error: InstanceType<typeof OpenAI.APIError>): number | undefined {
  const value = error.headers?.get?.('retry-after')
  const seconds = value ? Number(value) : NaN
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

/** Turns the SDK's errors into the three kinds the game runner knows. */
export function translateOpenAiError(error: unknown): unknown {
  if (error instanceof OpenAI.APIUserAbortError) {
    const aborted = new Error('The request was aborted')
    aborted.name = 'AbortError'
    return aborted
  }
  if (error instanceof OpenAI.RateLimitError) {
    // The same status covers "slow down" and "out of credit"; only the first is worth waiting for.
    if (error.code === 'insufficient_quota') {
      return new ProviderError('The OpenAI account has no credit left.')
    }
    return new RateLimitError('The OpenAI API rate limit was reached', retryAfterMs(error))
  }
  if (error instanceof OpenAI.AuthenticationError) {
    return new ProviderError('The OpenAI API key was refused.')
  }
  if (error instanceof OpenAI.APIConnectionError) {
    return new ProviderError('The OpenAI API could not be reached.')
  }
  if (error instanceof OpenAI.APIError) {
    return new ProviderError(
      `The OpenAI API refused the request (${error.status ?? 'no status'}): ${error.message}`
    )
  }
  return error
}

class OpenAiSession implements LlmSession {
  constructor(
    private readonly backend: OpenAiApiBackend,
    private readonly options: SessionOptions,
    private previousId: string | null = null
  ) {}

  fork(): LlmSession {
    return new OpenAiSession(this.backend, this.options, this.previousId)
  }

  async send(message: string, signal?: AbortSignal): Promise<LlmReply> {
    const { model, effort, client, prices } = this.backend.options
    const reasons = takesReasoning(model)
    const started = Date.now()

    const request = (withSummary: boolean): Promise<OpenAI.Responses.Response> =>
      client.responses.create(
        {
          model,
          // Instructions are not carried over from the previous response, so they go every time.
          instructions: this.options.system,
          input: message,
          ...(this.previousId ? { previous_response_id: this.previousId } : {}),
          // A single question needs no copy kept on OpenAI's side.
          store: this.options.persist,
          ...(reasons && (effort || withSummary)
            ? {
                reasoning: {
                  ...(effort ? { effort: effort as OpenAI.ReasoningEffort } : {}),
                  ...(withSummary ? { summary: 'auto' as const } : {})
                }
              }
            : {})
        },
        { signal }
      )

    let response: OpenAI.Responses.Response
    try {
      try {
        response = await request(this.backend.summaries && reasons)
      } catch (error) {
        // Reasoning summaries need a verified organisation on some models. Ask once more
        // without them, and stop asking for the rest of this run.
        const refusedSummary =
          this.backend.summaries &&
          reasons &&
          error instanceof OpenAI.BadRequestError &&
          /summary/i.test(error.message)
        if (!refusedSummary) throw error
        this.backend.summaries = false
        response = await request(false)
      }
    } catch (error) {
      throw translateOpenAiError(error)
    }

    if (response.status === 'failed' || response.error) {
      throw new ProviderError(
        `The OpenAI API failed: ${response.error?.message ?? response.status}`
      )
    }

    let summary = ''
    for (const item of response.output) {
      if (item.type === 'reasoning') {
        for (const part of item.summary ?? []) summary += (summary ? '\n' : '') + part.text
      }
    }

    if (this.options.persist) this.previousId = response.id

    const u = response.usage
    const cached = u?.input_tokens_details?.cached_tokens ?? 0
    const usage: Usage | undefined = u
      ? {
          inputTokens: u.input_tokens,
          outputTokens: u.output_tokens,
          cachedInputTokens: cached,
          reasoningTokens: u.output_tokens_details?.reasoning_tokens ?? 0
        }
      : undefined
    return {
      text: response.output_text ?? '',
      reasoningSummary: summary || undefined,
      usage,
      costUsd: u
        ? costOf(
            model,
            { input: u.input_tokens - cached, output: u.output_tokens, cachedInput: cached },
            prices
          )
        : undefined,
      durationMs: Date.now() - started
    }
  }
}

export class OpenAiApiBackend implements LlmBackend {
  /** Whether to ask for reasoning summaries; switched off if the API refuses them. */
  summaries = true

  constructor(readonly options: OpenAiApiOptions) {}

  openSession(options: SessionOptions): LlmSession {
    return new OpenAiSession(this, options)
  }
}

export function openAiClient(apiKey: string): OpenAI {
  return new OpenAI({ apiKey })
}
