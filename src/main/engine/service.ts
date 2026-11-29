// Finds the chess engine on this computer and hands out what the rest of the app needs from
// it: a judge for moves, and an opponent of a chosen strength.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineStatus, SeatSpec } from '@shared/types'
import { legalMoves } from '../core/rules'
import type { Player, PlayerAnswer, TurnRequest } from '../players/types'
import { isEngineSafe } from '../core/rules'
import { Analyst } from './analyst'
import { UciEngine, type SearchHistory } from './uci'

/**
 * Where the engine is: the path in `engines/engine.json`, which the setup script writes.
 * Looked for in each folder given, in order.
 */
export function locateEngine(folders: string[], override?: string): string | null {
  if (override && existsSync(override)) return override
  for (const folder of folders) {
    const manifest = join(folder, 'engine.json')
    if (!existsSync(manifest)) continue
    try {
      const { path } = JSON.parse(readFileSync(manifest, 'utf8')) as { path?: string }
      if (path && existsSync(join(folder, path))) return join(folder, path)
    } catch {
      // A damaged file is the same as none.
    }
  }
  return null
}

/**
 * The game so far, in the form an engine takes it, so that it knows which positions have
 * already come up. An illegal move that was let stand cannot be replayed by an engine, so the
 * history starts from the position after the last one; if even that is a position no game can
 * reach, there is no history to give.
 */
export function historyFor(turn: Pick<TurnRequest, 'fen' | 'moves'>): SearchHistory | undefined {
  const lastIllegal = turn.moves.map((move) => move.legal).lastIndexOf(false)
  const played = turn.moves.slice(lastIllegal + 1)
  if (!played.length) return undefined
  const startFen = played[0].fenBefore
  if (!isEngineSafe(startFen)) return undefined
  return { startFen, moves: played.map((move) => move.uci) }
}

/** The engine in a seat, at full strength or limited to a rating. */
export class EnginePlayer implements Player {
  private engine: Promise<UciEngine> | null = null

  constructor(
    readonly seat: SeatSpec,
    private readonly path: string
  ) {}

  private start(): Promise<UciEngine> {
    this.engine ??= UciEngine.start(this.path, {
      Threads: 1,
      Hash: 32,
      ...(this.seat.elo ? { UCI_LimitStrength: true, UCI_Elo: this.seat.elo } : {})
    })
    return this.engine
  }

  async requestMove(turn: TurnRequest, signal: AbortSignal): Promise<PlayerAnswer> {
    const started = Date.now()
    if (!isEngineSafe(turn.fen)) {
      // After an illegal move was let stand the engine cannot be given the position. It still
      // has to move, so it plays the first move the rules allow.
      return { moveText: legalMoves(turn.fen)[0]?.uci ?? '', durationMs: 0 }
    }
    const engine = await this.start()
    const found = await engine.search(
      turn.fen,
      { movetimeMs: this.seat.moveTimeMs ?? 300 },
      signal,
      historyFor(turn)
    )
    return { moveText: found.bestMove ?? '', durationMs: Date.now() - started }
  }

  async dispose(): Promise<void> {
    const engine = await this.engine?.catch(() => null)
    engine?.quit()
    this.engine = null
  }
}

export class EngineService {
  private judgeEngine: Promise<UciEngine> | null = null
  private probed: EngineStatus | null = null
  readonly analyst: Analyst | null

  constructor(
    private readonly path: string | null,
    options: { movetimeMs?: number; threads?: number } = {}
  ) {
    this.analyst = path
      ? new Analyst(() => this.judge(options.threads ?? 2), {
          movetimeMs: options.movetimeMs ?? 400
        })
      : null
  }

  private judge(threads: number): Promise<UciEngine> {
    if (this.judgeEngine) {
      const current = this.judgeEngine
      return current.then((engine) => {
        if (engine.alive) return engine
        // It has died since: start another.
        if (this.judgeEngine === current) this.judgeEngine = null
        return this.judge(threads)
      })
    }
    const starting = UciEngine.start(this.path!, { Threads: threads, Hash: 64 })
    this.judgeEngine = starting
    starting.catch(() => {
      if (this.judgeEngine === starting) this.judgeEngine = null
    })
    return starting
  }

  /** Whether there is an engine, what it is called and how weak it can be made. */
  async status(): Promise<EngineStatus> {
    if (this.probed) return this.probed
    if (!this.path) {
      return {
        found: false,
        note: 'No chess engine is installed. Run `npm run engine` to get Stockfish.'
      }
    }
    try {
      const engine = await this.judge(2)
      this.probed = {
        found: true,
        name: engine.name,
        eloMin: engine.eloRange?.min,
        eloMax: engine.eloRange?.max
      }
      return this.probed
    } catch (error) {
      return {
        found: false,
        note: `The chess engine would not start: ${error instanceof Error ? error.message : error}`
      }
    }
  }

  /** An opponent for a seat, or null when there is no engine. */
  player(seat: SeatSpec): Player | null {
    return this.path ? new EnginePlayer(seat, this.path) : null
  }

  quit(): void {
    void this.judgeEngine?.then((engine) => engine.quit()).catch(() => undefined)
    this.judgeEngine = null
  }
}
