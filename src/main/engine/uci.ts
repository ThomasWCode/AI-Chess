// Talks to a chess engine over UCI, the plain-text protocol every engine speaks: lines in on
// its standard input, lines out on its standard output.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

/** A score from the point of view of the side to move. */
export interface EngineScore {
  /** Centipawns, when no mate is in sight. */
  cp?: number
  /** Moves to mate: positive when the side to move mates. */
  mate?: number
}

export interface SearchResult extends EngineScore {
  /** The engine's choice, as squares (`e2e4`), or null when there is no legal move. */
  bestMove: string | null
  depth: number
  /** How the engine expects play to go on, as squares: the line the score belongs to. */
  line?: string[]
}

export interface SearchLimit {
  movetimeMs?: number
  depth?: number
}

/**
 * How a position was reached: a position, and the moves played from it as squares. An engine
 * given this knows which positions have come up before, and so sees a draw by repetition
 * coming; one given only the position it is to move in does not.
 */
export interface SearchHistory {
  startFen: string
  moves: string[]
}

/** Reads the score, depth and bound out of one `info` line. Returns null for a line without a score. */
export function parseInfo(line: string): (EngineScore & { depth: number; bound: boolean }) | null {
  const words = line.split(/\s+/)
  if (words[0] !== 'info') return null
  const at = words.indexOf('score')
  if (at < 0) return null
  const kind = words[at + 1]
  const value = Number(words[at + 2])
  if (!Number.isFinite(value)) return null
  const depthAt = words.indexOf('depth')
  const depth = depthAt >= 0 ? Number(words[depthAt + 1]) || 0 : 0
  const bound = words[at + 3] === 'lowerbound' || words[at + 3] === 'upperbound'
  if (kind === 'cp') return { cp: value, depth, bound }
  if (kind === 'mate') return { mate: value, depth, bound }
  return null
}

/** Reads the line of play out of one `info` line: the moves after `pv`, which always come last. */
export function parseLine(line: string): string[] | undefined {
  const words = line.split(/\s+/)
  const at = words.indexOf('pv')
  if (words[0] !== 'info' || at < 0) return undefined
  const moves = words.slice(at + 1).filter((word) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(word))
  return moves.length ? moves : undefined
}

/** Reads `option name UCI_Elo type spin default 1320 min 1320 max 3190`. */
export function parseEloRange(lines: string[]): { min: number; max: number } | undefined {
  for (const line of lines) {
    const match = /^option name UCI_Elo type spin .*\bmin (\d+) max (\d+)/.exec(line)
    if (match) return { min: Number(match[1]), max: Number(match[2]) }
  }
  return undefined
}

export class UciEngine {
  /** The engine's own name, such as `Stockfish 19`. */
  name = 'Engine'
  /** The strengths it can be limited to, if it can be. */
  eloRange: { min: number; max: number } | undefined

  private buffer = ''
  private listeners = new Set<(line: string) => void>()
  private queue: Promise<unknown> = Promise.resolve()
  private dead: Error | null = null

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      this.buffer += chunk
      const lines = this.buffer.split(/\r?\n/)
      this.buffer = lines.pop() ?? ''
      for (const line of lines) for (const listener of [...this.listeners]) listener(line.trim())
    })
    const died = (why: string): void => {
      if (this.dead) return
      this.dead = new Error(why)
      // Wake anything waiting for a line that will now never come.
      for (const listener of [...this.listeners]) listener('')
    }
    child.on('error', (error) => died(`The engine could not be run: ${error.message}`))
    child.on('exit', () => died('The engine stopped'))
    child.stdin.on('error', () => {})
  }

  /** How long a program is given to say it is a UCI engine. */
  static startTimeoutMs = 10_000

  /** How long past its time limit a search is waited for before the engine is given up on. */
  static searchGraceMs = 60_000

  /** Starts the engine and sets it up. Rejects if it does not answer as a UCI engine. */
  static async start(
    path: string,
    options: Record<string, string | number | boolean> = {},
    /** Arguments for the program, for an engine that needs some. */
    args: string[] = [],
    /** Told about the process as it is started, before anything is known about it. */
    onSpawn?: (child: ChildProcessWithoutNullStreams) => void
  ): Promise<UciEngine> {
    const child = spawn(path, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    onSpawn?.(child)
    const engine = new UciEngine(child)
    try {
      const intro: string[] = []
      engine.send('uci')
      await engine.until((line) => {
        intro.push(line)
        return line === 'uciok'
      }, UciEngine.startTimeoutMs)
      const id = intro.find((line) => line.startsWith('id name '))
      if (id) engine.name = id.slice('id name '.length)
      engine.eloRange = parseEloRange(intro)
      for (const [name, value] of Object.entries(options)) engine.setOption(name, value)
      await engine.ready()
      return engine
    } catch (error) {
      // A program that started but never answered as an engine must not be left running:
      // nothing else holds it, so nothing else could ever stop it.
      if (child.exitCode === null) child.kill()
      throw error
    }
  }

  private send(command: string): void {
    if (this.dead) throw this.dead
    this.child.stdin.write(command + '\n')
  }

  /** Resolves when a line satisfies `done`; rejects if the engine dies or takes too long. */
  private until(done: (line: string) => boolean, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: Error): void => {
        clearTimeout(timer)
        this.listeners.delete(listener)
        if (error) reject(error)
        else resolve()
      }
      const listener = (line: string): void => {
        if (this.dead) return finish(this.dead)
        try {
          if (done(line)) finish()
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)))
        }
      }
      const timer = setTimeout(
        () => finish(new Error('The engine did not answer in time')),
        timeoutMs
      )
      this.listeners.add(listener)
      if (this.dead) finish(this.dead)
    })
  }

  private async ready(): Promise<void> {
    this.send('isready')
    await this.until((line) => line === 'readyok', 30_000)
  }

  setOption(name: string, value: string | number | boolean): void {
    this.send(`setoption name ${name} value ${value}`)
  }

  /** One thing at a time: an engine has a single board in its head. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.catch(() => undefined)
    return next
  }

  /**
   * Searches a position. A signal that fires makes the engine stop and answer with what it has.
   * `onScore` is told each exact score as the search deepens.
   */
  search(
    fen: string,
    limit: SearchLimit,
    signal?: AbortSignal,
    history?: SearchHistory,
    onScore?: (found: Omit<SearchResult, 'bestMove'>) => void
  ): Promise<SearchResult> {
    return this.inTurn(async () => {
      let latest: Omit<SearchResult, 'bestMove'> = { depth: 0 }
      let bestMove: string | null = null
      const stop = (): void => {
        try {
          this.send('stop')
        } catch {
          // Already gone.
        }
      }
      signal?.addEventListener('abort', stop, { once: true })
      try {
        this.send(
          history?.moves.length
            ? `position fen ${history.startFen} moves ${history.moves.join(' ')}`
            : `position fen ${fen}`
        )
        const go = limit.depth
          ? `go depth ${limit.depth}`
          : `go movetime ${limit.movetimeMs ?? 300}`
        const budget =
          (limit.movetimeMs ?? 0) + UciEngine.searchGraceMs + (limit.depth ?? 0) * 5_000
        const waiting = this.until((line) => {
          if (line.startsWith('bestmove')) {
            const move = line.split(/\s+/)[1]
            bestMove = move && move !== '(none)' ? move : null
            return true
          }
          const info = parseInfo(line)
          // A bound is a guess that a deeper line will sharpen; an exact score replaces it.
          if (info && (!info.bound || latest.depth === 0)) {
            const played = parseLine(line)
            latest = {
              cp: info.cp,
              mate: info.mate,
              depth: info.depth,
              ...(played ? { line: played } : {})
            }
            if (!info.bound) onScore?.(latest)
          }
          return false
        }, budget)
        this.send(go)
        if (signal?.aborted) stop()
        await waiting
      } catch (error) {
        // The search never ended, so the engine may still be on it: its answer, when it came,
        // would be taken for the next position's. It is stopped for good, and whoever holds
        // it starts another.
        this.kill('The engine did not finish a search')
        throw error
      } finally {
        signal?.removeEventListener('abort', stop)
      }
      return { ...latest, bestMove }
    })
  }

  /** Clears what the engine remembers from earlier games. */
  async newGame(): Promise<void> {
    await this.inTurn(async () => {
      this.send('ucinewgame')
      await this.ready()
    })
  }

  get alive(): boolean {
    return this.dead === null
  }

  /** Stops the engine at once and marks it as gone. */
  private kill(why: string): void {
    if (this.dead) return
    this.dead = new Error(why)
    if (this.child.exitCode === null) this.child.kill()
  }

  quit(): void {
    if (this.dead) return
    try {
      this.send('quit')
    } catch {
      // Already gone.
    }
    const child = this.child
    setTimeout(() => {
      if (child.exitCode === null) child.kill()
    }, 1000).unref()
  }
}
