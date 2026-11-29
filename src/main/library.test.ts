import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { GameConfig, GameView, MoveEval } from '@shared/types'
import { UciEngine } from './engine/uci'
import { GameManager } from './games'
import { endedInDraw, importGames, reanalyse, type Judge } from './library'
import { Store } from './store/store'

const stores: Store[] = []
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
})

function setup(): { store: Store; games: GameManager; finished: Promise<void>; sent: GameView[] } {
  const dir = mkdtempSync(join(tmpdir(), 'aichess-library-'))
  const store = new Store(dir)
  stores.push(store)
  let done!: () => void
  const finished = new Promise<void>((resolve) => (done = resolve))
  const sent: GameView[] = []
  const games = new GameManager({
    store,
    playerDeps: (cfg) => ({ sessionsDir: join(dir, 'sessions'), commentary: cfg.commentary }),
    onUpdate: (view) => sent.push(view),
    onFinished: () => done()
  })
  return { store, games, finished, sent }
}

const config: GameConfig = {
  white: { route: 'random' },
  black: { route: 'random' },
  illegalPolicy: { mode: 'ask' },
  commentary: false,
  maxPlies: 4,
  stepMode: false
}

const GOOD = '[Event "One"]\n[White "Ada"]\n[Black "Grace"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n'
const BAD = '[Event "Two"]\n[Result "1-0"]\n\n1. e4 e4 1-0\n'

describe('importGames', () => {
  it('adds every game of a file', () => {
    const { store } = setup()
    expect(importGames(store, `${GOOD}\n${GOOD}`)).toBe(2)
    expect(store.listGames()).toHaveLength(2)
  })

  it('adds nothing when any game of the file cannot be read, and says which', () => {
    const { store } = setup()
    expect(() => importGames(store, `${GOOD}\n${BAD}`)).toThrow(/Game 2 of 2.*nothing was added/)
    expect(store.listGames()).toHaveLength(0)
  })

  it('refuses a file with no games', () => {
    const { store } = setup()
    expect(() => importGames(store, '   ')).toThrow('holds no games')
  })
})

/** A judge that gives every move the same verdict, and can do something as it looks at each. */
function judge(win: number, during: (ply: number) => void = () => undefined): Judge {
  return {
    judge: async (move): Promise<MoveEval> => {
      during(move.ply)
      return { win, cp: 12, class: 'good' }
    }
  }
}

describe('reanalyse', () => {
  it('updates the copy held in memory for a game played this session, so later reads see it', async () => {
    const { store, games, finished, sent } = setup()
    const started = games.start(config)
    if (!started.ok) throw new Error(started.error)
    await finished

    const outcome = await reanalyse(
      { games, store, judge: judge(61), send: (v) => sent.push(v) },
      started.value,
      {
        movetimeMs: 1
      }
    )
    expect(outcome).toEqual({ ok: true })
    // What the app reads next, and what is on disk, both hold the new verdicts.
    expect(games.view(started.value)!.game.moves.every((m) => m.eval?.win === 61)).toBe(true)
    expect(store.loadGame(started.value)!.game.moves.every((m) => m.eval?.win === 61)).toBe(true)
  })

  it('updates the file for a game from an earlier session, telling the window as it goes', async () => {
    const { store, games } = setup()
    importGames(store, GOOD)
    const id = store.listGames()[0].id
    const sent: GameView[] = []
    await reanalyse({ games, store, judge: judge(70), send: (v) => sent.push(v) }, id, {
      movetimeMs: 1
    })
    expect(sent).toHaveLength(2)
    expect(store.loadGame(id)!.game.moves.map((m) => m.eval?.win)).toEqual([70, 70])
  })

  it('does not bring back a stored game deleted while the engine was looking', async () => {
    const { store, games } = setup()
    importGames(store, GOOD)
    const id = store.listGames()[0].id
    const deleting = judge(70, (ply) => {
      if (ply === 1) games.remove(id)
    })
    await reanalyse({ games, store, judge: deleting, send: () => undefined }, id, { movetimeMs: 1 })
    expect(store.listGames()).toHaveLength(0)
  })

  it('does not bring back a game from this session deleted while the engine was looking', async () => {
    const { store, games, finished } = setup()
    const started = games.start(config)
    if (!started.ok) throw new Error(started.error)
    await finished
    const deleting = judge(70, (ply) => {
      if (ply === 2) games.remove(started.value)
    })
    await reanalyse({ games, store, judge: deleting, send: () => undefined }, started.value, {
      movetimeMs: 1
    })
    expect(store.listGames()).toHaveLength(0)
  })

  it('refuses a game that is still being played, and one that does not exist', async () => {
    const { store, games, finished } = setup()
    const started = games.start({ ...config, stepMode: true })
    if (!started.ok) throw new Error(started.error)
    const deps = { games, store, judge: judge(50), send: () => undefined }
    expect(await reanalyse(deps, started.value, { movetimeMs: 1 })).toMatchObject({ ok: false })
    expect(await reanalyse(deps, 'no-such-game', { movetimeMs: 1 })).toMatchObject({ ok: false })
    games.act(started.value, { type: 'abort' })
    await finished
  })
})

describe('a program that is not an engine', () => {
  it('is stopped when it never answers, not left running', async () => {
    // Node itself, told to sit and read its input forever: it starts, and says nothing.
    const dir = mkdtempSync(join(tmpdir(), 'aichess-notengine-'))
    const script = join(dir, 'silent.js')
    writeFileSync(script, 'process.stdin.resume()')
    const before = UciEngine.startTimeoutMs
    UciEngine.startTimeoutMs = 300
    let child: { exitCode: number | null; killed: boolean } | undefined
    try {
      await expect(
        UciEngine.start(process.execPath, {}, [script], (spawned) => (child = spawned))
      ).rejects.toThrow('did not answer in time')
    } finally {
      UciEngine.startTimeoutMs = before
    }
    expect(child?.killed).toBe(true)
  })
})

describe('endedInDraw', () => {
  const moves = [{}, {}, {}] as never[]

  it('is true only for the last move of a game drawn by repetition', () => {
    expect(endedInDraw({ termination: 'threefold-repetition', moves }, 3)).toBe(true)
    expect(endedInDraw({ termination: 'threefold-repetition', moves }, 2)).toBe(false)
    expect(endedInDraw({ termination: 'checkmate', moves }, 3)).toBe(false)
    expect(endedInDraw({ termination: undefined, moves }, 3)).toBe(false)
  })

  it('is passed to the judge when a game is looked at again', async () => {
    const { store, games } = setup()
    importGames(store, GOOD)
    const stored = store.loadGame(store.listGames()[0].id)!
    stored.game.termination = 'threefold-repetition'
    store.saveGame(stored.game, stored.transcripts)
    const told: boolean[] = []
    const recording: Judge = {
      judge: async (_move, _limit, drewTheGame) => {
        told.push(drewTheGame === true)
        return { win: 50 }
      }
    }
    await reanalyse({ games, store, judge: recording, send: () => undefined }, stored.game.id, {
      movetimeMs: 1
    })
    expect(told).toEqual([false, true])
  })
})
