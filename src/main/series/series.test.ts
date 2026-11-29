import { describe, expect, it } from 'vitest'
import { competitorKey, type GameConfig, type GameSnapshot, type SeatSpec } from '@shared/types'
import { standings, type SeriesConfig, type SeriesState } from '@shared/series'
import { SeriesManager, type SeriesDeps } from './manager'
import { checkSeries, estimate, gameConfig, schedule } from './schedule'

const a: SeatSpec = { route: 'anthropic-api', model: 'model-a', effort: 'low', infoLevel: 'board' }
const b: SeatSpec = { route: 'openai-api', model: 'model-b', effort: 'low', infoLevel: 'board' }
const c: SeatSpec = { route: 'random' }

function series(over: Partial<SeriesConfig> = {}): SeriesConfig {
  return {
    name: 'Test series',
    competitors: [a, b],
    gamesPerPairing: 2,
    illegalRetries: 3,
    commentary: false,
    maxPlies: 200,
    ...over
  }
}

describe('checkSeries', () => {
  it('accepts a series that can be played', () => {
    expect(() => checkSeries(series())).not.toThrow()
  })

  it('refuses one with too few competitors, a person, or the same competitor twice', () => {
    expect(() => checkSeries(series({ competitors: [a] }))).toThrow('at least two')
    expect(() => checkSeries(series({ competitors: [a, { route: 'human' }] }))).toThrow('person')
    expect(() => checkSeries(series({ competitors: [a, { ...a }] }))).toThrow('twice')
  })

  it('refuses a nameless series, a model seat with no model, and a cap of nothing', () => {
    expect(() => checkSeries(series({ name: '  ' }))).toThrow('name')
    expect(() => checkSeries(series({ competitors: [a, { route: 'claude-cli' }] }))).toThrow(
      'model'
    )
    expect(() => checkSeries(series({ budgetUsd: 0 }))).toThrow('cap')
  })

  it('refuses an opening the rules do not allow', () => {
    const openings = [{ name: 'Broken', moves: ['e4', 'e4'] }]
    expect(() => checkSeries(series({ openings }))).toThrow('Broken')
  })
})

describe('a series from before each seat said whether it is asked for its reasons', () => {
  it('has it written on every seat as it is read, and carries on as the same competitors', () => {
    const games = schedule(series())
    const old: SeriesState = {
      id: 'old',
      config: series({ commentary: true }),
      createdAt: 1,
      status: 'paused',
      games,
      spentUsd: 0
    }
    const started: GameConfig[] = []
    const manager = new SeriesManager({
      load: () => [old],
      save: () => undefined,
      remove: () => undefined,
      costHistory: () => new Map(),
      gameCost: () => undefined,
      startGame: (config) => {
        started.push(config)
        return { ok: true, value: 'game' }
      },
      abortGame: () => undefined,
      onUpdate: () => undefined
    })
    const [state] = manager.list()
    expect(state.config.competitors.map((seat) => seat.commentary)).toEqual([true, true])
    expect(state.config.commentary).toBe(false)
    expect(
      standings(state)
        .map((row) => row.key)
        .sort()
    ).toEqual([a, b].map((seat) => competitorKey({ ...seat, commentary: true })).sort())
    expect(manager.resume('old')).toEqual({ ok: true })
    expect(started[0].white.commentary).toBe(true)
    expect(started[0].commentary).toBe(false)
  })
})

describe('schedule', () => {
  it('has each pair swap colours from round to round', () => {
    const games = schedule(series({ gamesPerPairing: 2 }))
    expect(games).toHaveLength(2)
    expect(games.map((g) => g.round)).toEqual([1, 2])
    expect(competitorKey(games[0].white)).toBe(competitorKey(games[1].black))
    expect(competitorKey(games[0].black)).toBe(competitorKey(games[1].white))
  })

  it('has every pair meet in every round', () => {
    const games = schedule(series({ competitors: [a, b, c], gamesPerPairing: 4 }))
    expect(games).toHaveLength(12)
    for (let round = 1; round <= 4; round++) {
      const pairs = games
        .filter((g) => g.round === round)
        .map((g) => [competitorKey(g.white), competitorKey(g.black)].sort().join(' v '))
      expect(new Set(pairs).size).toBe(3)
    }
    // Over the four rounds each competitor has White as often as Black.
    for (const seat of [a, b, c]) {
      const key = competitorKey(seat)
      const white = games.filter((g) => competitorKey(g.white) === key).length
      const black = games.filter((g) => competitorKey(g.black) === key).length
      expect(white).toBe(black)
    }
  })

  it('gives each opening to both sides before moving to the next', () => {
    const openings = [
      { name: 'Open', moves: ['e4', 'e5'] },
      { name: 'Closed', moves: ['d4', 'd5'] }
    ]
    const games = schedule(series({ gamesPerPairing: 4, openings }))
    expect(games.map((g) => g.opening?.name)).toEqual(['Open', 'Open', 'Closed', 'Closed'])
  })

  it('turns a scheduled game into settings that never stop to ask', () => {
    const cfg = series({ illegalRetries: 2, openings: [{ name: 'Open', moves: ['e4', 'e5'] }] })
    expect(gameConfig(cfg, schedule(cfg)[0])).toMatchObject({
      illegalPolicy: { mode: 'auto', retries: 2 },
      openingMoves: ['e4', 'e5'],
      openingName: 'Open',
      stepMode: false,
      maxPlies: 200
    })
  })
})

describe('estimate', () => {
  it('says a series with no paid seat costs nothing', () => {
    expect(
      estimate(series({ competitors: [c, { route: 'stockfish', elo: 1500 }] }), new Map())
    ).toEqual({
      games: 2,
      paid: false,
      basedOn: 0,
      unknown: []
    })
  })

  it('adds up what each paid competitor’s games have cost before', () => {
    const history = new Map([
      [competitorKey(a), { games: 10, averageUsd: 0.02 }],
      [competitorKey(b), { games: 4, averageUsd: 0.05 }]
    ])
    const found = estimate(series({ gamesPerPairing: 6 }), history)
    expect(found.games).toBe(6)
    expect(found.estimateUsd).toBeCloseTo(6 * 0.07)
    expect(found.basedOn).toBe(14)
    expect(found.unknown).toEqual([])
  })

  it('names the paid competitors it knows nothing about, and gives no figure if that is all of them', () => {
    const some = estimate(series(), new Map([[competitorKey(a), { games: 3, averageUsd: 0.01 }]]))
    expect(some.unknown).toEqual([competitorKey(b)])
    expect(some.estimateUsd).toBeCloseTo(0.02)
    expect(estimate(series(), new Map()).estimateUsd).toBeUndefined()
  })
})

/** A series manager whose games are "played" by the test calling finish(). */
function harness(over: Partial<SeriesDeps> = {}): {
  manager: SeriesManager
  started: { id: string; config: GameConfig; seriesId: string }[]
  aborted: string[]
  saved: SeriesState[]
  finish: (index: number, game: Partial<GameSnapshot>) => void
} {
  const started: { id: string; config: GameConfig; seriesId: string }[] = []
  const aborted: string[] = []
  const saved: SeriesState[] = []
  const manager = new SeriesManager({
    load: () => [],
    save: (state) => saved.push(JSON.parse(JSON.stringify(state))),
    remove: () => undefined,
    costHistory: () => new Map(),
    gameCost: () => undefined,
    startGame: (config, seriesId) => {
      const id = `game-${started.length + 1}`
      started.push({ id, config, seriesId })
      return { ok: true, value: id }
    },
    abortGame: (id) => aborted.push(id),
    onUpdate: () => undefined,
    now: () => 1000,
    ...over
  })
  const finish = (index: number, game: Partial<GameSnapshot>): void => {
    const { id, seriesId } = started[index]
    manager.gameFinished(
      {
        id,
        status: 'finished',
        result: '1-0',
        termination: 'checkmate',
        flags: {},
        white: { costUsd: 0.01 },
        black: { costUsd: 0.02 },
        ...game
      } as GameSnapshot,
      seriesId
    )
  }
  return { manager, started, aborted, saved, finish }
}

describe('SeriesManager', () => {
  it('plays the games one after another and finishes', () => {
    const { manager, started, finish } = harness()
    const outcome = manager.start(series())
    if (!outcome.ok) throw new Error(outcome.error)
    expect(started).toHaveLength(1)
    finish(0, { result: '1-0' })
    expect(started).toHaveLength(2)
    finish(1, { result: '1/2-1/2' })

    const state = manager.get(outcome.value)!
    expect(state.status).toBe('finished')
    expect(state.games.map((g) => g.status)).toEqual(['done', 'done'])
    expect(state.spentUsd).toBeCloseTo(0.06)
    // Game 1's White won, then they drew: 1.5 points to 0.5.
    expect(standings(state).map((row) => row.points)).toEqual([1.5, 0.5])
  })

  it('refuses a series that could not be played', () => {
    const { manager, started } = harness()
    expect(manager.start(series({ competitors: [a] }))).toMatchObject({ ok: false })
    expect(started).toHaveLength(0)
  })

  it('pauses at its spending cap, and carries on when the cap is raised', () => {
    const { manager, started, finish } = harness()
    const outcome = manager.start(series({ gamesPerPairing: 3, budgetUsd: 0.05 }))
    if (!outcome.ok) throw new Error(outcome.error)
    finish(0, {})
    finish(1, {}) // 0.06 spent: over the cap, with a game still to play
    const state = manager.get(outcome.value)!
    expect(state.status).toBe('paused')
    expect(state.note).toContain('spending cap of $0.05')
    expect(started).toHaveLength(2)

    expect(manager.resume(outcome.value)).toMatchObject({ ok: false })
    expect(manager.resume(outcome.value, 1)).toEqual({ ok: true })
    expect(started).toHaveLength(3)
  })

  it('does not stop at the cap when no game is left to play', () => {
    const { manager, finish } = harness()
    const outcome = manager.start(series({ gamesPerPairing: 1, budgetUsd: 0.01 }))
    if (!outcome.ok) throw new Error(outcome.error)
    finish(0, {})
    expect(manager.get(outcome.value)!.status).toBe('finished')
  })

  it('waits when a game stops on an error, and plays that game again on resume', () => {
    const { manager, started, finish } = harness()
    const outcome = manager.start(series())
    if (!outcome.ok) throw new Error(outcome.error)
    finish(0, { status: 'interrupted', result: undefined, statusNote: 'The key was refused.' })
    const state = manager.get(outcome.value)!
    expect(state.status).toBe('paused')
    expect(state.note).toContain('The key was refused.')
    expect(state.games[0]).toMatchObject({ status: 'pending', gameId: undefined })

    manager.resume(outcome.value)
    expect(started).toHaveLength(2)
    expect(started[1].config.white).toEqual(started[0].config.white)
  })

  it('waits when a game cannot even start', () => {
    const { manager } = harness({ startGame: () => ({ ok: false, error: 'No key was found.' }) })
    const outcome = manager.start(series())
    if (!outcome.ok) throw new Error(outcome.error)
    expect(manager.get(outcome.value)).toMatchObject({ status: 'paused' })
    expect(manager.get(outcome.value)!.note).toContain('No key was found.')
  })

  it('lets the game in play finish when paused, and starts no other', () => {
    const { manager, started, finish } = harness()
    const outcome = manager.start(series())
    if (!outcome.ok) throw new Error(outcome.error)
    manager.pause(outcome.value)
    finish(0, {})
    expect(started).toHaveLength(1)
    expect(manager.get(outcome.value)!.games[0].status).toBe('done')
    manager.resume(outcome.value)
    expect(started).toHaveLength(2)
  })

  it('stops the game in play when stopped, and can then be deleted', () => {
    const { manager, aborted, finish } = harness()
    const outcome = manager.start(series())
    if (!outcome.ok) throw new Error(outcome.error)
    expect(manager.remove(outcome.value)).toMatchObject({ ok: false })
    manager.stop(outcome.value)
    expect(aborted).toEqual(['game-1'])
    finish(0, { status: 'interrupted', result: undefined })
    expect(manager.get(outcome.value)).toMatchObject({ status: 'stopped' })
    expect(manager.get(outcome.value)!.games[0].status).toBe('failed')
    expect(manager.remove(outcome.value)).toEqual({ ok: true })
    expect(manager.list()).toHaveLength(0)
  })

  it('comes back paused after the app was closed mid-series, with the unfinished game to replay', () => {
    const first = harness()
    const outcome = first.manager.start(series())
    if (!outcome.ok) throw new Error(outcome.error)
    const left = first.saved[first.saved.length - 1]
    expect(left.games[0].status).toBe('playing')

    const second = harness({ load: () => [left] })
    const state = second.manager.get(outcome.value)!
    expect(state.status).toBe('paused')
    expect(state.games[0]).toMatchObject({ status: 'pending', gameId: undefined })
    second.manager.resume(outcome.value)
    expect(second.started).toHaveLength(1)
  })
})

describe('edges found in review', () => {
  it('finishes when its last game ends, even if a pause was asked for meanwhile', () => {
    const { manager, finish } = harness()
    const outcome = manager.start(series({ gamesPerPairing: 1, budgetUsd: 0.01 }))
    if (!outcome.ok) throw new Error(outcome.error)
    manager.pause(outcome.value)
    finish(0, {})
    const state = manager.get(outcome.value)!
    expect(state.status).toBe('finished')
    expect(state.note).toBeUndefined()
    // Finished, so it can be deleted.
    expect(manager.remove(outcome.value)).toEqual({ ok: true })
  })

  it('stays stopped when the game it stopped ends', () => {
    const { manager, finish } = harness()
    const outcome = manager.start(series({ gamesPerPairing: 1 }))
    if (!outcome.ok) throw new Error(outcome.error)
    manager.stop(outcome.value)
    finish(0, { status: 'interrupted', result: undefined })
    expect(manager.get(outcome.value)!.status).toBe('stopped')
  })

  it('counts what an unfinished game had spent when the app closed, once', () => {
    const first = harness()
    const outcome = first.manager.start(series({ budgetUsd: 1 }))
    if (!outcome.ok) throw new Error(outcome.error)
    const left = first.saved[first.saved.length - 1]

    const asked: string[] = []
    const second = harness({
      load: () => [left],
      gameCost: (id) => {
        asked.push(id)
        return 0.4
      }
    })
    expect(asked).toEqual(['game-1'])
    expect(second.manager.get(outcome.value)!.spentUsd).toBeCloseTo(0.4)

    // Loaded again from what was saved, nothing is counted a second time.
    const saved = second.saved[second.saved.length - 1]
    const third = harness({ load: () => [saved], gameCost: () => 0.4 })
    expect(third.manager.get(outcome.value)!.spentUsd).toBeCloseTo(0.4)
  })
})

describe('talking to a model after its series game has ended', () => {
  const after = (id: string, white: number, black: number): GameSnapshot =>
    ({ id, white: { costUsd: white }, black: { costUsd: black } }) as GameSnapshot

  it('adds what the conversation cost to the series, once', () => {
    const { manager, started, finish } = harness()
    const outcome = manager.start(series({ gamesPerPairing: 3, budgetUsd: 1 }))
    if (!outcome.ok) throw new Error(outcome.error)
    finish(0, {}) // 0.03 counted for the first game
    const state = manager.get(outcome.value)!
    expect(state.spentUsd).toBeCloseTo(0.03)

    // The first game now stands at 0.10: seven cents of talk on top.
    manager.gameCostChanged(after(started[0].id, 0.06, 0.04), outcome.value)
    expect(state.spentUsd).toBeCloseTo(0.1)
    expect(state.games[0].costUsd).toBeCloseTo(0.1)
    // Told the same figure again, nothing more is added.
    manager.gameCostChanged(after(started[0].id, 0.06, 0.04), outcome.value)
    expect(state.spentUsd).toBeCloseTo(0.1)
  })

  it('leaves a game still being played to be counted when it ends', () => {
    const { manager, started } = harness()
    const outcome = manager.start(series({ budgetUsd: 1 }))
    if (!outcome.ok) throw new Error(outcome.error)
    manager.gameCostChanged(after(started[0].id, 0.5, 0.5), outcome.value)
    expect(manager.get(outcome.value)!.spentUsd).toBe(0)
  })

  it('holds the next game back once the talk has taken the series over its cap', () => {
    const { manager, started, finish } = harness()
    const outcome = manager.start(series({ gamesPerPairing: 3, budgetUsd: 0.2 }))
    if (!outcome.ok) throw new Error(outcome.error)
    finish(0, {})
    expect(started).toHaveLength(2)
    // While the second game is played, talk about the first takes the total past the cap.
    manager.gameCostChanged(after(started[0].id, 0.2, 0.2), outcome.value)
    expect(manager.get(outcome.value)!.status).toBe('running')
    finish(1, {})
    // The second game's end sees the true total and stops before a third.
    expect(manager.get(outcome.value)!.status).toBe('paused')
    expect(started).toHaveLength(2)
  })
})
