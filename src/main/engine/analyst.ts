// The engine as a judge. It is asked about positions one at a time, remembers what it said,
// and turns two positions (before a move and after) into a verdict on the move.
// Nothing here is ever shown to a player.

import type { MoveEval, MoveRecord } from '@shared/types'
import { isEngineSafe, positionStatus, tryMove, turnOf } from '../core/rules'
import { finalEval, fromSideToMove, judgeMove, type PositionEval } from './judge'
import type { SearchLimit, SearchResult } from './uci'

/** The part of an engine the analyst uses, so a test can stand in for it. */
export interface Searcher {
  search(fen: string, limit: SearchLimit, signal?: AbortSignal): Promise<SearchResult>
}

export interface AnalystOptions {
  /** How long the engine looks at each position. */
  movetimeMs: number
  /** How many positions to remember. */
  cacheSize?: number
}

export class Analyst {
  private readonly cache = new Map<string, Promise<PositionEval | null>>()
  private readonly cacheSize: number

  constructor(
    /** Started on first use, and started again if it has died. */
    private readonly engine: () => Promise<Searcher>,
    private readonly options: AnalystOptions
  ) {
    this.cacheSize = options.cacheSize ?? 2000
  }

  /**
   * How a position stands, or null when it cannot be judged: a position no game can reach
   * (after an illegal move was let stand) is not something an engine can be given.
   */
  evaluate(fen: string, limit?: SearchLimit): Promise<PositionEval | null> {
    // Remembered by the search that was really made, so a view found with a shorter look is
    // not given back once the admin has asked for a longer one.
    const search = limit ?? { movetimeMs: this.options.movetimeMs }
    const key = `${fen}|${search.depth ?? ''}|${search.movetimeMs ?? ''}`
    const known = this.cache.get(key)
    if (known) return known
    const pending = this.look(fen, search).catch(() => null)
    this.cache.set(key, pending)
    if (this.cache.size > this.cacheSize) {
      // Maps keep the order things were added in, so the first key is the oldest.
      this.cache.delete(this.cache.keys().next().value as string)
    }
    // A failure is not worth remembering: the engine may be back next time.
    void pending.then((result) => {
      if (result === null && this.cache.get(key) === pending) this.cache.delete(key)
    })
    return pending
  }

  private async look(fen: string, limit: SearchLimit): Promise<PositionEval | null> {
    let status: ReturnType<typeof positionStatus>
    try {
      status = positionStatus(fen)
    } catch {
      return null
    }
    if (status.over) return finalEval(status.result, status.termination === 'checkmate')
    if (!isEngineSafe(fen)) return null
    const engine = await this.engine()
    const found = await engine.search(fen, limit)
    if (found.cp === undefined && found.mate === undefined) return null
    return fromSideToMove(found, turnOf(fen), found.depth, found.bestMove ?? undefined)
  }

  /** Changes how long the engine looks at each position from now on. */
  setMovetime(ms: number): void {
    this.options.movetimeMs = ms
  }

  /**
   * The engine's view of one move, or null when either position around it cannot be judged.
   *
   * `drewTheGame` is for a move that ended the game in a draw the position alone does not
   * show, which is a draw by repetition. The position after it may look winning; the game was
   * drawn all the same, and the move is judged as the draw it made.
   */
  async judge(
    move: MoveRecord,
    limit?: SearchLimit,
    drewTheGame = false
  ): Promise<MoveEval | null> {
    const [before, after] = await Promise.all([
      this.evaluate(move.fenBefore, limit),
      drewTheGame ? finalEval('1/2-1/2', false) : this.evaluate(move.fenAfter, limit)
    ])
    if (!after) return null
    if (!before || !move.legal) {
      // The position after can be judged even when the move cannot: an illegal move that was
      // let stand, or one played from an impossible position.
      return { win: after.win, cp: after.cp, mate: after.mate, depth: after.depth }
    }
    const verdict = judgeMove(move.color, move.uci, before, after)
    const best = before.bestMove ? tryMove(move.fenBefore, before.bestMove) : null
    return best ? { ...verdict, bestSan: best.san } : verdict
  }
}
