// The engine as a judge. It is asked about positions one at a time, remembers what it said,
// and turns two positions (before a move and after) into a verdict on the move.
// Nothing here is ever shown to a player.

import type { MoveEval, MoveRecord } from '@shared/types'
import { isEngineSafe, positionStatus, tryMove, turnOf } from '../core/rules'
import { finalEval, fromSideToMove, judgeMove, type PositionEval } from './judge'
import { reasonFor } from './reason'
import type { SearchHistory, SearchLimit, SearchResult } from './uci'

/** The part of an engine the analyst uses, so a test can stand in for it. */
export interface Searcher {
  search(
    fen: string,
    limit: SearchLimit,
    signal?: AbortSignal,
    history?: SearchHistory,
    onScore?: (found: Omit<SearchResult, 'bestMove'>) => void
  ): Promise<SearchResult>
}

export interface AnalystOptions {
  /** How long the engine looks at each position. */
  movetimeMs: number
  /** How many positions to remember. */
  cacheSize?: number
}

/** How long the engine first looks at a new position, so there is something to show at once. */
export const QUICK_MS = 50

/**
 * The kinds of look, the most pressing first: a first glance at a new position, the look every
 * position gets, and the look that lasts as long as it is let.
 */
const ORDER = { quick: 0, standard: 1, long: 2 }
type Kind = keyof typeof ORDER

interface Job {
  fen: string
  limit: SearchLimit
  kind: Kind
  /** Later jobs of a kind go first, so the newest position does. */
  number: number
  signal?: AbortSignal
  onEval?: (found: PositionEval) => void
  /** Told when something more pressing stops the look. */
  onAside?: () => void
  done: (found: PositionEval | null) => void
  fail: (error: unknown) => void
}

export class Analyst {
  private readonly cache = new Map<string, Promise<PositionEval | null>>()
  /** The deepest look there has been at each position, whatever kind it was. */
  private readonly deepest = new Map<string, PositionEval>()
  private readonly cacheSize: number
  private readonly waiting: Job[] = []
  private running: { job: Job; controller: AbortController; pushedAside: boolean } | null = null
  private asked = 0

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
  evaluate(fen: string, limit?: SearchLimit, order?: number): Promise<PositionEval | null> {
    // Remembered by the search that was really made, so a view found with a shorter look is
    // not given back once the admin has asked for a longer one.
    const search = limit ?? { movetimeMs: this.options.movetimeMs }
    const key = `${fen}|${search.depth ?? ''}|${search.movetimeMs ?? ''}`
    const known = this.cache.get(key)
    if (known) return known
    const pending = this.look(fen, search, 'standard', { order }).catch(() => null)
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

  /** A place in the order of looks, taken when a position comes up: the latest goes first. */
  takeOrder(): number {
    return this.asked++
  }

  /** A first glance at a position, ahead of everything else. */
  glance(fen: string, order?: number): Promise<PositionEval | null> {
    return this.look(fen, { movetimeMs: QUICK_MS }, 'quick', { order }).catch(() => null)
  }

  /**
   * Looks at a position until the signal fires, the time is up or something more pressing comes.
   * `onEval` is told what has been found as the search deepens; what it had found when it was
   * stopped is kept.
   */
  stare(
    fen: string,
    movetimeMs: number,
    signal: AbortSignal,
    onEval: (found: PositionEval) => void
  ): Promise<{ found: PositionEval | null; pushedAside: boolean }> {
    let pushedAside = false
    const aside = (): void => {
      pushedAside = true
    }
    return this.look(fen, { movetimeMs }, 'long', { signal, onEval, onAside: aside })
      .catch(() => null)
      .then((found) => ({ found, pushedAside }))
  }

  /** Whether the engine could say anything about a position. */
  canJudge(fen: string): boolean {
    try {
      return positionStatus(fen).over || isEngineSafe(fen)
    } catch {
      return false
    }
  }

  /** The deepest view of a position there has been so far. */
  best(fen: string): PositionEval | undefined {
    return this.deepest.get(fen)
  }

  private keep(fen: string, found: PositionEval): void {
    const known = this.deepest.get(fen)
    if (known && known.depth > found.depth) return
    this.deepest.delete(fen)
    this.deepest.set(fen, found)
    if (this.deepest.size > this.cacheSize) {
      this.deepest.delete(this.deepest.keys().next().value as string)
    }
  }

  private async look(
    fen: string,
    limit: SearchLimit,
    kind: Kind,
    extra: Pick<Job, 'signal' | 'onEval' | 'onAside'> & { order?: number } = {}
  ): Promise<PositionEval | null> {
    let status: ReturnType<typeof positionStatus>
    try {
      status = positionStatus(fen)
    } catch {
      return null
    }
    if (status.over) {
      const settled = finalEval(status.result, status.termination === 'checkmate')
      this.keep(fen, settled)
      return settled
    }
    if (!isEngineSafe(fen)) return null
    const { order, ...rest } = extra
    return new Promise((done, fail) => {
      this.waiting.push({
        fen,
        limit,
        kind,
        number: order ?? this.takeOrder(),
        ...rest,
        done,
        fail
      })
      this.next()
    })
  }

  /** Starts the most pressing look there is, pushing aside one that is less so. */
  private next(): void {
    let best: Job | undefined
    for (const job of this.waiting) {
      const sooner =
        !best ||
        ORDER[job.kind] < ORDER[best.kind] ||
        (job.kind === best.kind && job.number > best.number)
      if (sooner) best = job
    }
    if (!best) return
    if (this.running) {
      if (ORDER[best.kind] < ORDER[this.running.job.kind] && !this.running.pushedAside) {
        this.running.pushedAside = true
        this.running.job.onAside?.()
        this.running.controller.abort()
      }
      return
    }
    this.waiting.splice(this.waiting.indexOf(best), 1)
    if (best.signal?.aborted) {
      best.done(null)
      return this.next()
    }
    void this.run(best)
  }

  private async run(job: Job): Promise<void> {
    const controller = new AbortController()
    const running = { job, controller, pushedAside: false }
    this.running = running
    const stop = (): void => controller.abort()
    job.signal?.addEventListener('abort', stop, { once: true })
    const read = (found: Omit<SearchResult, 'bestMove'>, choice?: string): PositionEval | null => {
      if (found.cp === undefined && found.mate === undefined) return null
      // A search cut short can end on another move than the line its score belongs to. The
      // score, the choice and the line are always given together.
      return fromSideToMove(
        found,
        turnOf(job.fen),
        found.depth,
        found.line?.[0] ?? choice,
        found.line
      )
    }
    try {
      const engine = await this.engine()
      const found = await engine.search(
        job.fen,
        job.limit,
        controller.signal,
        undefined,
        job.onEval &&
          ((score) => {
            const so = read(score)
            if (!so || controller.signal.aborted) return
            this.keep(job.fen, so)
            job.onEval!(so)
          })
      )
      const result = read(found, found.bestMove ?? undefined)
      if (result) this.keep(job.fen, result)
      // A standard look that was pushed aside has not had its time, and goes back to wait for it.
      if (running.pushedAside && job.kind === 'standard') this.waiting.push(job)
      else job.done(result)
    } catch (error) {
      job.fail(error)
    } finally {
      job.signal?.removeEventListener('abort', stop)
      this.running = null
      this.next()
    }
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
    return after ? this.verdict(move, before, after, drewTheGame) : null
  }

  /**
   * The engine's view of a move from what it knows so far, or null when it knows nothing of the
   * position after it. The move itself is judged only when `whole`: that is, when both positions
   * have had a proper look.
   */
  verdictSoFar(move: MoveRecord, whole: boolean, drewTheGame: boolean): MoveEval | null {
    const after = drewTheGame ? finalEval('1/2-1/2', false) : this.best(move.fenAfter)
    const before = whole ? this.best(move.fenBefore) : null
    // Only so many positions are remembered: one that has been forgotten leaves its verdict be.
    if (!after || before === undefined) return null
    return this.verdict(move, before, after, drewTheGame)
  }

  private verdict(
    move: MoveRecord,
    before: PositionEval | null,
    after: PositionEval,
    drewTheGame: boolean
  ): MoveEval {
    if (!before || !move.legal) {
      // The position after can be judged even when the move cannot: an illegal move that was
      // let stand, or one played from an impossible position.
      return {
        win: after.win,
        cp: after.cp,
        mate: after.mate,
        depth: after.depth,
        ...(after.bestMove ? { nextBest: after.bestMove } : {})
      }
    }
    const verdict = judgeMove(move.color, move.uci, before, after)
    const best = before.bestMove ? tryMove(move.fenBefore, before.bestMove) : null
    const named = best ? { ...verdict, bestSan: best.san } : verdict
    const marked = verdict.class !== 'best' && verdict.class !== 'good'
    // Only a look that gave a line of play has anything to take a reason from.
    if (!marked || (!before.line && !after.line)) return named
    return {
      ...named,
      before: { win: before.win, cp: before.cp, mate: before.mate },
      ...reasonFor(move, before, after, drewTheGame)
    }
  }
}
