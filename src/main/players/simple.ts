// The two players that are not models or engines: one that moves at random, and a person.

import type { SeatSpec, SquareMove } from '@shared/types'
import type { Player, PlayerAnswer, TurnRequest } from './types'

/** A small seeded generator, so a random game can be replayed in a test. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1
  return () => {
    // xorshift32
    state ^= state << 13
    state >>>= 0
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0
    return state / 0x100000000
  }
}

/** Plays any legal move with equal chance: the weakest opponent there is, and a floor for the ratings. */
export class RandomPlayer implements Player {
  constructor(
    readonly seat: SeatSpec,
    private readonly random: () => number = Math.random
  ) {}

  async requestMove(turn: TurnRequest): Promise<PlayerAnswer> {
    const choice = turn.legal[Math.floor(this.random() * turn.legal.length)]
    return { moveText: choice?.uci ?? '', durationMs: 0 }
  }

  async dispose(): Promise<void> {
    // Nothing to release.
  }
}

/** A person at the board. The move arrives from the UI whenever they make it. */
export class HumanPlayer implements Player {
  private waiting: {
    resolve: (answer: PlayerAnswer) => void
    reject: (error: Error) => void
    since: number
  } | null = null

  constructor(readonly seat: SeatSpec) {}

  requestMove(_turn: TurnRequest, signal: AbortSignal): Promise<PlayerAnswer> {
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        this.waiting = null
        const error = new Error('The request was aborted')
        error.name = 'AbortError'
        reject(error)
      }
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
      this.waiting = {
        since: Date.now(),
        reject,
        resolve: (answer) => {
          signal.removeEventListener('abort', onAbort)
          resolve(answer)
        }
      }
    })
  }

  /** True when a move was being waited for. */
  submit(move: SquareMove): boolean {
    if (!this.waiting) return false
    const { resolve, since } = this.waiting
    this.waiting = null
    resolve({
      moveText: move.from + move.to + (move.promotion ?? ''),
      durationMs: Date.now() - since
    })
    return true
  }

  get isWaiting(): boolean {
    return this.waiting !== null
  }

  async dispose(): Promise<void> {
    this.waiting = null
  }
}
