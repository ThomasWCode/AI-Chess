// Stand-ins for tests: a model route that answers from a script, and a player that does too.

import type { SeatSpec } from '@shared/types'
import type {
  LlmBackend,
  LlmReply,
  LlmSession,
  OnThinking,
  Player,
  PlayerAnswer,
  SessionOptions,
  TurnRequest
} from '../players/types'

export interface SentMessage {
  session: number
  /** The session this one was copied from, if any. */
  forkedFrom?: number
  system: string
  persist: boolean
  message: string
}

/** A model route that replies with the next line of a script and remembers what it was sent. */
export class ScriptedBackend implements LlmBackend {
  readonly sent: SentMessage[] = []
  private sessions = 0

  constructor(private readonly replies: (string | Error | ((message: string) => string))[]) {}

  openSession(options: SessionOptions, forkedFrom?: number): LlmSession {
    const session = ++this.sessions
    return {
      send: async (message: string, signal?: AbortSignal): Promise<LlmReply> => {
        if (signal?.aborted) {
          const error = new Error('The request was aborted')
          error.name = 'AbortError'
          throw error
        }
        this.sent.push({
          session,
          forkedFrom,
          system: options.system,
          persist: options.persist,
          message
        })
        const next = this.replies.shift()
        if (next === undefined) throw new Error('The script has run out of replies')
        if (next instanceof Error) throw next
        const text = typeof next === 'function' ? next(message) : next
        return { text, durationMs: 5, usage: { inputTokens: 10, outputTokens: 2 }, costUsd: 0.001 }
      },
      fork: () => this.openSession(options, session)
    }
  }
}

/** A player that gives the next answer of a script: move text, or a function of the turn. */
export class ScriptedPlayer implements Player {
  readonly turns: TurnRequest[] = []
  /** Set by a test that asks where the pieces are. */
  recall?: Player['recall']

  constructor(
    readonly seat: SeatSpec,
    private readonly script: (string | Error | ((turn: TurnRequest) => string | Promise<string>))[]
  ) {}

  async requestMove(
    turn: TurnRequest,
    signal: AbortSignal,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _onThinking?: OnThinking
  ): Promise<PlayerAnswer> {
    this.turns.push(turn)
    const next = this.script.shift()
    if (next === undefined) {
      // Out of script: wait until the game cuts the request short.
      return new Promise((_, reject) => {
        const abort = (): void => {
          const error = new Error('The request was aborted')
          error.name = 'AbortError'
          reject(error)
        }
        if (signal.aborted) abort()
        else signal.addEventListener('abort', abort, { once: true })
      })
    }
    if (next instanceof Error) throw next
    const moveText = typeof next === 'function' ? await next(turn) : next
    return { moveText, rawReply: `MOVE: ${moveText}`, durationMs: 7, costUsd: 0.002 }
  }

  async dispose(): Promise<void> {
    // Nothing to release.
  }
}

export const modelSeat = (over: Partial<SeatSpec> = {}): SeatSpec => ({
  route: 'anthropic-api',
  model: 'test-model',
  effort: 'low',
  infoLevel: 'board',
  ...over
})
