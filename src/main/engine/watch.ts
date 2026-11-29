// Keeps the engine's view of the games being played up with them. Every new position gets a
// glance at once, a proper look when the engine is free, and then, while it is still on the
// board, a look that lasts until the next move.

import type { GameSnapshot, MoveEval } from '@shared/types'
import { endedInDraw } from '../library'
import type { Analyst } from './analyst'

/** The part of the analyst this uses, so a test can stand in for it. */
export type Watcher = Pick<
  Analyst,
  'evaluate' | 'glance' | 'stare' | 'best' | 'canJudge' | 'verdictSoFar' | 'takeOrder'
>

export interface WatchDeps {
  analyst: Watcher
  /** A game being watched as it stands now, or undefined when it is gone. */
  game: (id: string) => GameSnapshot | undefined
  setEval: (id: string, ply: number, verdict: MoveEval) => void
  /** Writes a game's file again, its verdicts having changed. */
  save: (id: string) => void
  /** Tells the window, when what changed is only how far behind the engine is. */
  changed: (id: string) => void
  /** How long a position on the board is looked at for; 0 not to. Read each time. */
  longMs: () => number
  now?: () => number
}

/** A look that failed is asked for again, but an engine that cannot run is not asked for ever. */
const ATTEMPTS = 3
/** The bar moves at most this often while the engine looks on. */
const TICK_MS = 250
/** Not worth going back to a long look for less than this. */
const LEAST_MS = 500

interface Watched {
  /** A series plays with nobody watching, so its positions get no long look. */
  series: boolean
  /** Positions the engine has been asked about. */
  seen: Set<string>
  /** Positions that have not had their proper look yet. */
  pending: Set<string>
  /** Positions that have. */
  looked: Set<string>
  /** The position on the board. */
  current: string
  /** What is looking at it, when something is. */
  staring: AbortController | null
  /** How long the position on the board has been looked at for so far. */
  stared: number
  /** Each move's verdict when the file was last written. */
  written: Map<number, string>
}

export class Watch {
  private readonly games = new Map<string, Watched>()
  private readonly now: () => number
  private closed = false

  constructor(private readonly deps: WatchDeps) {
    this.now = deps.now ?? Date.now
  }

  /** How many of a game's positions are still waiting for their proper look. */
  behind(id: string): number {
    return this.games.get(id)?.pending.size ?? 0
  }

  /** Called with a game as it starts and after every change to it. */
  update(game: GameSnapshot, series: boolean): void {
    if (this.closed) return
    const positions = [game.startFen, ...game.moves.map((move) => move.fenAfter)]
    const current = positions[positions.length - 1]
    let watched = this.games.get(game.id)
    if (!watched) {
      watched = {
        series,
        seen: new Set(),
        pending: new Set(),
        looked: new Set(),
        current,
        staring: null,
        stared: 0,
        written: new Map()
      }
      this.games.set(game.id, watched)
    }
    if (watched.current !== current) {
      watched.staring?.abort()
      watched.staring = null
      watched.current = current
      watched.stared = 0
      // Back at a position that has had its proper look: there is time to look on.
      if (watched.looked.has(current)) void this.stareAt(game.id, watched, current)
    }
    const fresh = positions.filter((fen) => !watched.seen.has(fen))
    for (const fen of fresh) {
      watched.seen.add(fen)
      if (!this.deps.analyst.canJudge(fen)) continue
      watched.pending.add(fen)
      void this.lookAt(game.id, watched, fen, this.deps.analyst.takeOrder())
    }
    // A move taken back and played again is a new one, and what is known of its position is put
    // to it at once. Giving a verdict is a change itself and comes back here, where it finds
    // nothing more to give.
    const known = new Set(
      game.moves
        .filter((move) => !move.eval && this.deps.analyst.best(move.fenAfter))
        .map((move) => move.fenAfter)
    )
    for (const fen of known) this.judgeAround(game.id, watched, fen, watched.looked.has(fen))
    // A position taken back is no longer waited for.
    if (watched.pending.size) {
      const there = new Set(positions)
      for (const fen of watched.pending) if (!there.has(fen)) watched.pending.delete(fen)
    }
  }

  /** A game that has been deleted is not looked at any more. */
  gone(id: string): void {
    this.games.get(id)?.staring?.abort()
    this.games.delete(id)
  }

  /** The app is closing. */
  close(): void {
    // What a long look has found is kept, although it never ended.
    for (const [id, watched] of this.games) this.judgeAround(id, watched, watched.current, true)
    this.closed = true
    for (const id of [...this.games.keys()]) this.gone(id)
  }

  private here(id: string, watched: Watched): boolean {
    return !this.closed && this.games.get(id) === watched
  }

  private async lookAt(id: string, watched: Watched, fen: string, order: number): Promise<void> {
    const { analyst } = this.deps
    if (!analyst.best(fen)) await analyst.glance(fen, order)
    if (!this.here(id, watched)) return
    this.judgeAround(id, watched, fen, false)
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const found = await analyst.evaluate(fen, undefined, order)
      if (!this.here(id, watched)) return
      if (found) {
        watched.looked.add(fen)
        break
      }
    }
    watched.pending.delete(fen)
    this.judgeAround(id, watched, fen, true)
    this.deps.changed(id)
    if (watched.current === fen && watched.looked.has(fen)) await this.stareAt(id, watched, fen)
  }

  private async stareAt(id: string, watched: Watched, fen: string): Promise<void> {
    while (this.here(id, watched) && watched.current === fen && !watched.series) {
      const left = this.deps.longMs() - watched.stared
      if (left < LEAST_MS || watched.staring) return
      const controller = new AbortController()
      watched.staring = controller
      let told = 0
      let began = 0
      const look = await this.deps.analyst.stare(fen, left, controller.signal, () => {
        const now = this.now()
        began ||= now
        if (now - told < TICK_MS || !this.here(id, watched)) return
        told = now
        this.judgeAround(id, watched, fen, false)
      })
      if (watched.staring === controller) watched.staring = null
      if (!this.here(id, watched)) return
      this.judgeAround(id, watched, fen, true)
      // Its time is up, unless something more pressing pushed it aside: then it goes on after.
      if (controller.signal.aborted || !look.pushedAside) return
      if (began) watched.stared += this.now() - began
    }
  }

  /** Works out again the verdicts that rest on a position, and writes them down when told to. */
  private judgeAround(id: string, watched: Watched, fen: string, write: boolean): void {
    const game = this.deps.game(id)
    if (!game) return
    for (const move of game.moves) {
      if (move.fenAfter !== fen && move.fenBefore !== fen) continue
      const whole = watched.looked.has(move.fenBefore) && watched.looked.has(move.fenAfter)
      const verdict = this.deps.analyst.verdictSoFar(move, whole, endedInDraw(game, move.ply))
      if (!verdict || JSON.stringify(verdict) === JSON.stringify(move.eval)) continue
      this.deps.setEval(id, move.ply, verdict)
    }
    if (write) this.write(id, watched)
  }

  /** Writes a game's file again if any verdict has changed since it was last written. */
  private write(id: string, watched: Watched): void {
    let changed = false
    for (const move of this.deps.game(id)?.moves ?? []) {
      if (!move.eval) continue
      const now = JSON.stringify(move.eval)
      if (watched.written.get(move.ply) === now) continue
      watched.written.set(move.ply, now)
      changed = true
    }
    if (changed) this.deps.save(id)
  }
}
