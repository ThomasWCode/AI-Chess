import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MAX_PLIES, START_FEN, type GameConfig, type GameView } from '@shared/types'
import { GameManager, checkConfig, toView } from './games'
import { Store } from './store/store'

function config(over: Partial<GameConfig> = {}): GameConfig {
  return {
    white: { route: 'random' },
    black: { route: 'random' },
    illegalPolicy: { mode: 'ask' },
    commentary: false,
    maxPlies: DEFAULT_MAX_PLIES,
    stepMode: false,
    ...over
  }
}

describe('checkConfig', () => {
  it('accepts a game that can be played', () => {
    expect(() => checkConfig(config({ openingMoves: ['e4', 'e5'] }))).not.toThrow()
  })

  it('refuses a model seat with no model', () => {
    expect(() => checkConfig(config({ white: { route: 'claude-cli' } }))).toThrow(
      'White has no model'
    )
  })

  it('refuses a starting position that is not one', () => {
    expect(() => checkConfig(config({ startFen: 'nonsense' }))).toThrow('starting position')
  })

  it('refuses an opening with a move the rules do not allow', () => {
    expect(() => checkConfig(config({ openingMoves: ['e4', 'e4'] }))).toThrow('"e4" is not legal')
  })

  it('refuses a spending cap of nothing', () => {
    for (const budgetUsd of [0, -1, Number.NaN, Infinity]) {
      expect(() => checkConfig(config({ budgetUsd }))).toThrow('more than nothing')
    }
    expect(() => checkConfig(config({ budgetUsd: 0.01 }))).not.toThrow()
  })

  it('refuses a move cap below one', () => {
    expect(() => checkConfig(config({ maxPlies: 0 }))).toThrow('move cap')
  })
})

const stores: Store[] = []
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
})

function manager(): {
  games: GameManager
  store: Store
  updates: GameView[]
  finished: Promise<void>
} {
  const dir = mkdtempSync(join(tmpdir(), 'aichess-games-'))
  const store = new Store(dir)
  stores.push(store)
  const updates: GameView[] = []
  let done!: () => void
  const finished = new Promise<void>((resolve) => (done = resolve))
  const games = new GameManager({
    store,
    playerDeps: (cfg) => ({ sessionsDir: join(dir, 'sessions'), commentary: cfg.commentary }),
    onUpdate: (view) => updates.push(view),
    onFinished: () => done()
  })
  return { games, store, updates, finished }
}

describe('GameManager', () => {
  it('plays a game to the end, tells the UI as it goes, and saves it', async () => {
    const { games, store, updates, finished } = manager()
    const started = games.start(config({ maxPlies: 6 }), 'series-9')
    if (!started.ok) throw new Error(started.error)
    await finished

    const last = updates[updates.length - 1]
    expect(last.game).toMatchObject({
      id: started.value,
      status: 'finished',
      termination: 'move-cap'
    })
    expect(last.game.moves).toHaveLength(6)
    expect(store.listGames()[0]).toMatchObject({
      id: started.value,
      plies: 6,
      seriesId: 'series-9'
    })
    expect(games.active()).toHaveLength(0)
    // A finished game can still be looked at.
    expect(games.view(started.value)?.game.status).toBe('finished')
  })

  it('says why a game could not start, and starts nothing', () => {
    const { games, store } = manager()
    const outcome = games.start(config({ white: { route: 'claude-cli' } }))
    expect(outcome).toEqual({ ok: false, error: 'White has no model chosen.' })
    expect(store.listGames()).toHaveLength(0)
  })

  it('passes on what the admin does', async () => {
    const { games, finished } = manager()
    const started = games.start(config({ stepMode: true }))
    if (!started.ok) throw new Error(started.error)
    const id = started.value

    expect(games.active().map((v) => v.game.id)).toEqual([id])
    expect(games.act(id, { type: 'force-move', move: { from: 'e2', to: 'e4' } })).toEqual({
      ok: true
    })
    expect(games.view(id)?.game.moves.map((m) => m.san)).toEqual(['e4'])
    expect(games.act(id, { type: 'decide-illegal', decision: { action: 'retry' } })).toEqual({
      ok: false,
      error: 'No illegal move is waiting for a decision.'
    })
    expect(games.act(id, { type: 'adjudicate', result: '1-0' })).toEqual({ ok: true })
    await finished
    expect(games.view(id)?.game).toMatchObject({ result: '1-0', termination: 'admin-decision' })
    expect(games.act('no-such-game', { type: 'pause' })).toMatchObject({ ok: false })
  })
})

describe('what the window is sent last', () => {
  it('is the game with the verdict the engine added as it heard of the change', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aichess-games-'))
    const store = new Store(dir)
    stores.push(store)
    const updates: GameView[] = []
    const games: GameManager = new GameManager({
      store,
      playerDeps: () => ({ sessionsDir: dir, commentary: false }),
      onUpdate: (view) => updates.push(view),
      onChange: (game) => {
        const bare = game.moves.find((move) => !move.eval)
        if (bare) games.runner(game.id)?.setEval(bare.ply, { win: 60 })
      }
    })
    const started = games.start(config({ stepMode: true }))
    if (!started.ok) throw new Error(started.error)
    await new Promise((resolve) => setImmediate(resolve))
    games.act(started.value, { type: 'force-move', move: { from: 'e2', to: 'e4' } })
    expect(updates[updates.length - 1].game.moves[0].eval).toEqual({ win: 60 })
    games.abortAll()
  })
})

describe('toView', () => {
  it('gives the board what it needs to let someone move', async () => {
    const { games, finished } = manager()
    const started = games.start(config({ stepMode: true }))
    if (!started.ok) throw new Error(started.error)
    const view = games.view(started.value)!
    expect(view.game.fen).toBe(START_FEN)
    expect(view.destinations['e2']).toEqual(['e3', 'e4'])
    expect(view.check).toBe(false)
    games.act(started.value, { type: 'abort' })
    await finished
    // Nothing can be moved in a game that is over.
    expect(toView(games.view(started.value)!.game).destinations).toEqual({})
  })
})

describe('deleting a game that is being played', () => {
  it('stops it and leaves nothing behind, even after its last save would have run', async () => {
    const { games, store, finished } = manager()
    const started = games.start(config({ stepMode: true }))
    if (!started.ok) throw new Error(started.error)
    expect(store.listGames()).toHaveLength(1)

    games.remove(started.value)
    await finished
    // The game's own ending tries to save it once more; it must stay gone.
    await new Promise((resolve) => setImmediate(resolve))
    expect(store.listGames()).toHaveLength(0)
    expect(readdirSync(store.gamesDir)).toHaveLength(0)
    expect(games.view(started.value)).toBeNull()
  })
})
