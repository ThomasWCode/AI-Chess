// What a player is, as the game runner sees it, and what a model route has to provide.

import type { Color, MoveRecord, SeatSpec, TranscriptEntry, Usage } from '@shared/types'

export type { TranscriptEntry }
import type { RetryFacts } from '../core/prompts'

/** A route has hit its usage or rate limit. The game waits and asks again. */
export class RateLimitError extends Error {
  constructor(
    message: string,
    /** How long the route said to wait, when it said. */
    readonly retryAfterMs?: number
  ) {
    super(message)
    this.name = 'RateLimitError'
  }
}

/** A route failed in a way waiting will not fix: a refused key, a missing program, a declined request. */
export class ProviderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProviderError'
  }
}

export function isAbort(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' ||
      error.name === 'APIUserAbortError' ||
      /aborted/i.test(error.message))
  )
}

/** One answer from a model. */
export interface LlmReply {
  text: string
  /** A summary of the model's thinking, where the route gives one. */
  reasoningSummary?: string
  usage?: Usage
  /** What the call cost. Zero on the subscription routes. */
  costUsd?: number
  durationMs: number
  /** Names of any tools the model used. There should be none. */
  toolUse?: string[]
}

/** Told each piece of a model's thinking as it comes. A route with none to give never calls it. */
export type OnThinking = (text: string) => void

/** A conversation with a model. */
export interface LlmSession {
  send(message: string, signal?: AbortSignal, onThinking?: OnThinking): Promise<LlmReply>
  /** A copy that carries on from here without touching this one. */
  fork(): LlmSession
}

export interface SessionOptions {
  system: string
  /** True when later messages will continue this conversation; false for a single question. */
  persist: boolean
}

/** One way of reaching a model: a CLI or an API, with the model and effort already chosen. */
export interface LlmBackend {
  openSession(options: SessionOptions): LlmSession
}

/** What a player is given when it is asked to move. */
export interface TurnRequest {
  color: Color
  fen: string
  /** Where the game started, when not the usual position. */
  customStartFen?: string
  moves: MoveRecord[]
  legal: { san: string; uci: string }[]
  /** Set when the previous answer this turn was not a legal move. */
  retry?: RetryFacts
}

export interface PlayerAnswer {
  /** The move as the player wrote it; '' when a model's reply held none. */
  moveText: string
  rawReply?: string
  comment?: string
  reasoningSummary?: string
  usage?: Usage
  costUsd?: number
  durationMs: number
  toolUse?: string[]
}

export interface ChatAnswer {
  text: string
  usage?: Usage
  costUsd?: number
  durationMs?: number
  /** True when nothing was sent yet: the note goes to the model with its next move. */
  queued?: boolean
}

export type ChatMode =
  /** A copy of the model's conversation: the game itself is untouched. */
  | 'side'
  /** Into the game itself. The game stops counting for ratings. */
  | 'game'

export interface Player {
  readonly seat: SeatSpec
  requestMove(
    turn: TurnRequest,
    signal: AbortSignal,
    onThinking?: OnThinking
  ): Promise<PlayerAnswer>
  /** Only model players can be talked to. */
  chat?(
    message: string,
    mode: ChatMode,
    turn: TurnRequest,
    signal?: AbortSignal
  ): Promise<ChatAnswer>
  /** Asks a model playing blind where it thinks the pieces are, on a copy of its conversation. */
  recall?(turn: TurnRequest, signal?: AbortSignal): Promise<ChatAnswer>
  /** Everything said to and by a model player, in order. */
  transcript?(): TranscriptEntry[]
  dispose(): Promise<void>
}
