// What a model says it is thinking, while it thinks. It comes a few words at a time, so it goes to
// the window by a lighter way than the game itself, which is sent whole after every change.

import type { ThinkingText } from '@shared/types'

/** How often the window is told, at most. */
const GAP_MS = 100

export interface FeedDeps {
  send: (piece: ThinkingText) => void
  /** Stands in for the timer in a test. */
  later?: (work: () => void, ms: number) => void
}

export class ThinkingFeed {
  /** All that has come for the request each game is waiting on. */
  private readonly whole = new Map<string, ThinkingText>()
  /** What has come since the window was last told. */
  private readonly waiting = new Map<string, ThinkingText>()
  private due = false
  private readonly later: (work: () => void, ms: number) => void

  constructor(private readonly deps: FeedDeps) {
    this.later = deps.later ?? ((work, ms) => void setTimeout(work, ms))
  }

  /** A piece of text from the request a game is waiting on. */
  add(piece: Omit<ThinkingText, 'at'>): void {
    const known = this.whole.get(piece.id)
    const before = known?.since === piece.since ? known.text : ''
    this.whole.set(piece.id, { ...piece, text: before + piece.text, at: 0 })
    const held = this.waiting.get(piece.id)
    this.waiting.set(
      piece.id,
      held?.since === piece.since
        ? { ...held, text: held.text + piece.text }
        : { ...piece, at: before.length }
    )
    if (this.due) return
    this.due = true
    this.later(() => this.flush(), GAP_MS)
  }

  private flush(): void {
    this.due = false
    for (const piece of this.waiting.values()) this.deps.send(piece)
    this.waiting.clear()
  }

  /** The request a game waits on has changed: what came for another is let go. */
  waitingOn(id: string, since: number | undefined): void {
    if (this.whole.get(id)?.since !== since) this.whole.delete(id)
    if (this.waiting.get(id)?.since !== since) this.waiting.delete(id)
  }

  /** All that has come so far for the request a game is waiting on. */
  so(id: string): ThinkingText | null {
    return this.whole.get(id) ?? null
  }
}
