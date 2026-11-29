import { describe, expect, it } from 'vitest'
import {
  START_FEN,
  type GameSnapshot,
  type MoveEval,
  type MoveRecord,
  type SeatState
} from '@shared/types'
import { playLine, turnOf } from '../core/rules'
import { Analyst, type Searcher } from './analyst'
import type { SearchLimit, SearchResult } from './uci'
import { Watch } from './watch'

const STANDARD = 400
const LONG = 15_000

/** One search the stand-in engine has been asked for, to be answered by the test. */
interface Asked {
  fen: string
  limit: SearchLimit
  kind: 'quick' | 'standard' | 'long'
  signal: AbortSignal
  deepen: (cp: number, depth: number) => void
  answer: (over?: Partial<SearchResult>) => Promise<void>
  fail: () => Promise<void>
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve))
}

/** An engine that answers when told to, or with what it has when it is stopped. */
function standIn(): { searcher: Searcher; asked: Asked[]; running: () => Asked } {
  const asked: Asked[] = []
  const searcher: Searcher = {
    search: (fen, limit, signal, _history, onScore) =>
      new Promise((resolve, reject) => {
        let latest: SearchResult = { bestMove: null, depth: 0 }
        signal?.addEventListener('abort', () => resolve(latest), { once: true })
        asked.push({
          fen,
          limit,
          kind:
            limit.movetimeMs === 50 ? 'quick' : limit.movetimeMs === STANDARD ? 'standard' : 'long',
          signal: signal!,
          deepen: (cp, depth) => {
            latest = { cp, depth, bestMove: null }
            onScore?.(latest)
          },
          answer: async (over) => {
            resolve({ cp: 20, depth: 8, bestMove: null, ...over })
            await settle()
          },
          fail: async () => {
            reject(new Error('the engine stopped'))
            await settle()
          }
        })
      })
  }
  return { searcher, asked, running: () => asked[asked.length - 1] }
}

const seat = (): SeatState => ({
  spec: { route: 'random' },
  key: 'random',
  label: 'Random mover',
  costUsd: 0,
  thinkingMs: 0,
  illegalAttempts: 0
})

/** A game the test moves along by hand. */
function table(): {
  game: GameSnapshot
  play: (san: string) => void
  takeBack: () => void
  watch: Watch
  engine: ReturnType<typeof standIn>
  saves: () => number
  changes: () => number
  clock: { now: number }
} {
  const engine = standIn()
  const clock = { now: 0 }
  let saves = 0
  let changes = 0
  const game: GameSnapshot = {
    id: 'g',
    config: {
      white: { route: 'random' },
      black: { route: 'random' },
      illegalPolicy: { mode: 'ask' },
      commentary: false,
      maxPlies: 400,
      stepMode: false
    },
    status: 'running',
    stepMode: false,
    fen: START_FEN,
    startFen: START_FEN,
    turn: 'w',
    moves: [],
    flags: {},
    white: seat(),
    black: seat(),
    chat: [],
    createdAt: 0
  }
  const watch = new Watch({
    analyst: new Analyst(async () => engine.searcher, { movetimeMs: STANDARD }),
    game: (id) =>
      id === game.id ? { ...game, moves: game.moves.map((m) => ({ ...m })) } : undefined,
    setEval: (_id, ply, verdict: MoveEval) => {
      game.moves[ply - 1].eval = verdict
    },
    save: () => saves++,
    changed: () => changes++,
    longMs: () => LONG,
    now: () => clock.now
  })
  const play = (san: string): void => {
    const [move] = playLine(game.fen, [san])
    const record: MoveRecord = {
      ply: game.moves.length + 1,
      color: turnOf(game.fen),
      san: move.san,
      uci: move.uci,
      fenBefore: game.fen,
      fenAfter: move.fenAfter,
      legal: true,
      source: 'player',
      attempts: []
    }
    game.moves.push(record)
    game.fen = move.fenAfter
    watch.update(game, false)
  }
  const takeBack = (): void => {
    game.fen = game.moves.pop()!.fenBefore
    watch.update(game, false)
  }
  return {
    game,
    play,
    takeBack,
    watch,
    engine,
    saves: () => saves,
    changes: () => changes,
    clock
  }
}

/** Answers everything asked, quick and standard, until only a long look is left. */
async function catchUp(engine: ReturnType<typeof standIn>): Promise<void> {
  for (;;) {
    await settle()
    const now = engine.running()
    if (now.kind === 'long') return
    await now.answer()
  }
}

describe('looking at a game as it is played', () => {
  it('gives a new position a glance, then a proper look, then a long one', async () => {
    const { watch, game, engine } = table()
    watch.update(game, false)
    await catchUp(engine)
    expect(engine.asked.map((a) => a.kind)).toEqual(['quick', 'standard', 'long'])
    expect(engine.running().limit.movetimeMs).toBe(LONG)
    expect(watch.behind('g')).toBe(0)
  })

  it('looks at the newest position first, and catches up from there backwards', async () => {
    const { watch, game, play, engine } = table()
    watch.update(game, false)
    play('e4')
    play('e5')
    play('Nf3')
    await catchUp(engine)
    const fens = game.moves.map((m) => m.fenAfter)
    const of = (kind: string): string[] =>
      engine.asked.filter((a) => a.kind === kind).map((a) => a.fen)
    // The first was already being looked at when the others came.
    expect(of('quick')).toEqual([START_FEN, fens[2], fens[1], fens[0]])
    expect(of('standard').slice(0, 3)).toEqual([fens[2], fens[1], fens[0]])
    expect(of('long')).toEqual([fens[2]])
  })

  it('says how far behind it is, and the file is written once a look', async () => {
    const { watch, game, play, engine, saves } = table()
    watch.update(game, false)
    play('e4')
    play('e5')
    await settle()
    expect(watch.behind('g')).toBe(3)
    await catchUp(engine)
    expect(watch.behind('g')).toBe(0)
    const before = saves()
    expect(before).toBeGreaterThan(0)
    expect(before).toBeLessThanOrEqual(3)
    // Deepening writes nothing.
    engine.running().deepen(30, 20)
    engine.running().deepen(40, 21)
    expect(saves()).toBe(before)
  })

  it('shows a score from a glance, and marks nothing before the proper look', async () => {
    const { watch, game, play, engine } = table()
    watch.update(game, false)
    await catchUp(engine)
    play('a3')
    await settle()
    expect(engine.running()).toMatchObject({ kind: 'quick', fen: game.fen })
    await engine.running().answer({ cp: 900, depth: 4 })
    expect(game.moves[0].eval).toMatchObject({ cp: -900 })
    expect(game.moves[0].eval?.class).toBeUndefined()
    expect(game.moves[0].eval?.accuracy).toBeUndefined()
    await engine.running().answer({ cp: 900, depth: 12 })
    expect(game.moves[0].eval).toMatchObject({ class: 'blunder' })
  })

  it('stops a long look when a move is played, and keeps what it had found', async () => {
    const { watch, game, play, engine } = table()
    watch.update(game, false)
    play('e4')
    await catchUp(engine)
    const long = engine.running()
    expect(long).toMatchObject({ kind: 'long', fen: game.fen })
    long.deepen(-55, 30)
    play('e5')
    await settle()
    expect(long.signal.aborted).toBe(true)
    expect(game.moves[0].eval).toMatchObject({ cp: 55, depth: 30 })
    expect(engine.running()).toMatchObject({ kind: 'quick', fen: game.fen })
  })

  it('stops a long look when a move is taken back, and looks on at the position before', async () => {
    const { watch, game, play, takeBack, engine } = table()
    watch.update(game, false)
    play('e4')
    await catchUp(engine)
    const long = engine.running()
    takeBack()
    await settle()
    expect(long.signal.aborted).toBe(true)
    expect(engine.running()).toMatchObject({ kind: 'long', fen: START_FEN })
  })

  it('gives a move taken back and played again its verdict, though nothing is left to look at', async () => {
    const { watch, game, play, takeBack, engine } = table()
    watch.update(game, true)
    await settle()
    await engine.running().answer()
    await engine.running().answer()
    const again = (): void => {
      watch.update(game, true)
    }
    play('e4')
    await settle()
    await engine.running().answer()
    await engine.running().answer()
    expect(game.moves[0].eval?.class).toBeDefined()
    takeBack()
    play('e4')
    again()
    expect(game.moves[0].eval?.class).toBeDefined()
  })

  it('keeps what a long look had found when the app closes', async () => {
    const { watch, game, play, engine, saves } = table()
    watch.update(game, false)
    play('e4')
    await catchUp(engine)
    const before = saves()
    engine.running().deepen(-55, 30)
    expect(saves()).toBe(before)
    watch.close()
    expect(saves()).toBe(before + 1)
    expect(game.moves[0].eval).toMatchObject({ depth: 30 })
  })

  it('is not stopped by a pause, and is not asked for again when its time is up', async () => {
    const { watch, game, engine } = table()
    watch.update(game, false)
    await catchUp(engine)
    const long = engine.running()
    watch.update({ ...game, status: 'paused' }, false)
    await settle()
    expect(long.signal.aborted).toBe(false)
    await long.answer({ depth: 30 })
    expect(engine.running()).toBe(long)
  })

  it('moves the bar during a long look, at most four times a second', async () => {
    const { watch, game, play, engine, clock } = table()
    watch.update(game, false)
    play('e4')
    await catchUp(engine)
    clock.now = 1000
    engine.running().deepen(-10, 20)
    expect(game.moves[0].eval).toMatchObject({ depth: 20 })
    clock.now = 1100
    engine.running().deepen(-20, 21)
    expect(game.moves[0].eval).toMatchObject({ depth: 20 })
    clock.now = 1300
    engine.running().deepen(-30, 22)
    expect(game.moves[0].eval).toMatchObject({ depth: 22, cp: 30 })
  })

  it('goes on with a long look that something more pressing pushed aside', async () => {
    const { watch, game, engine, clock } = table()
    watch.update(game, false)
    await catchUp(engine)
    const long = engine.running()
    clock.now = 1000
    long.deepen(10, 20)
    clock.now = 5000
    // Another game has a new position.
    watch.update({ ...game, id: 'other', startFen: playLine(START_FEN, ['d4'])[0].fenAfter }, true)
    await settle()
    expect(long.signal.aborted).toBe(true)
    await engine.running().answer()
    await engine.running().answer()
    expect(engine.running()).toMatchObject({
      kind: 'long',
      fen: START_FEN,
      limit: { movetimeMs: LONG - 4000 }
    })
  })

  it('gives a series game no long look', async () => {
    const { watch, game, engine } = table()
    watch.update(game, true)
    await settle()
    await engine.running().answer()
    await engine.running().answer()
    expect(engine.asked.map((a) => a.kind)).toEqual(['quick', 'standard'])
  })

  it('asks again for a look that failed, but not for ever', async () => {
    const { watch, game, engine } = table()
    watch.update(game, false)
    await settle()
    await engine.running().answer()
    for (let i = 0; i < 3; i++) await engine.running().fail()
    expect(engine.asked.map((a) => a.kind)).toEqual(['quick', 'standard', 'standard', 'standard'])
    expect(watch.behind('g')).toBe(0)
  })

  it('works out a verdict again when a deeper look lands', async () => {
    const { watch, game, play, engine } = table()
    watch.update(game, false)
    await catchUp(engine)
    play('a3')
    await settle()
    await engine.running().answer({ cp: 20, depth: 6 })
    await engine.running().answer({ cp: 20, depth: 12 })
    expect(game.moves[0].eval).toMatchObject({ class: 'good' })
    await engine.running().answer({ cp: 900, depth: 30 })
    expect(game.moves[0].eval).toMatchObject({ class: 'blunder', depth: 30 })
  })

  it('has nothing more to do with a game that is deleted, or once the app is closing', async () => {
    const { watch, game, engine, saves } = table()
    watch.update(game, false)
    await catchUp(engine)
    const long = engine.running()
    watch.gone('g')
    await settle()
    expect(long.signal.aborted).toBe(true)
    expect(watch.behind('g')).toBe(0)
    expect(saves()).toBe(0)
    watch.close()
    watch.update(game, false)
    await settle()
    expect(engine.running()).toBe(long)
  })
})
