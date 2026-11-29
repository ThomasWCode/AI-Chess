import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { SeriesState } from '@shared/series'
import { DEFAULT_MAX_PLIES, type GameSnapshot } from '@shared/types'
import { GameRunner } from '../core/gameRunner'
import { toPgn } from '../core/pgn'
import { ScriptedPlayer, modelSeat } from '../testing/fakes'
import { Store, fileStem } from './store'

const open: Store[] = []
function store(dir = mkdtempSync(join(tmpdir(), 'aichess-store-'))): Store {
  const s = new Store(dir)
  open.push(s)
  return s
}
afterEach(() => {
  for (const s of open.splice(0)) s.close()
})

async function played(white: string[], black: string[], id?: string): Promise<GameRunner> {
  const config = {
    white: modelSeat({ model: 'white-model' }),
    black: modelSeat({ model: 'black-model' }),
    illegalPolicy: { mode: 'auto' as const, retries: 0 },
    commentary: false,
    maxPlies: DEFAULT_MAX_PLIES,
    stepMode: false,
    openingName: 'Test opening'
  }
  const runner = new GameRunner(
    config,
    { w: new ScriptedPlayer(config.white, white), b: new ScriptedPlayer(config.black, black) },
    { id, now: () => Date.UTC(2026, 10, 28, 22, 31) }
  )
  await runner.run()
  return runner
}

describe('Store', () => {
  it('writes a game as a JSON file and a PGN file, and lists it', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'], 'ab12cd34-0000-4000-8000-000000000000')
    s.saveGame(runner.snapshot(), runner.transcripts())

    expect(readdirSync(s.gamesDir).sort()).toEqual([
      '2026-11-28_2231_white-model_vs_black-model_ab12cd34.json',
      '2026-11-28_2231_white-model_vs_black-model_ab12cd34.pgn'
    ])
    const [row] = s.listGames()
    expect(row).toMatchObject({
      id: runner.id,
      status: 'finished',
      result: '0-1',
      termination: 'checkmate',
      rated: true,
      plies: 4,
      opening: 'Test opening',
      whiteLabel: runner.snapshot().white.label
    })
    expect(row.costUsd).toBeCloseTo(0.008)
  })

  it('loads back exactly what was saved', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    s.saveGame(runner.snapshot(), runner.transcripts())
    expect(s.loadGame(runner.id)?.game).toEqual(JSON.parse(JSON.stringify(runner.snapshot())))
    expect(s.loadGame('no-such-game')).toBeNull()
  })

  it('keeps one file and one row when a game is saved again', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    s.saveGame(runner.snapshot(), runner.transcripts())
    s.saveGame(runner.snapshot(), runner.transcripts(), 'series-1')
    expect(s.listGames()).toHaveLength(1)
    expect(s.listGames()[0].seriesId).toBe('series-1')
    expect(readdirSync(s.gamesDir)).toHaveLength(2)
  })

  it('rebuilds its index from the game files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aichess-store-'))
    const first = store(dir)
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    first.saveGame(runner.snapshot(), runner.transcripts())
    first.close()
    open.length = 0
    for (const name of readdirSync(dir)) {
      if (name.startsWith('aichess.db')) rmSync(join(dir, name))
    }
    writeFileSync(join(dir, 'games', 'stray.json'), '{"not": "a game"}')

    const second = store(dir)
    expect(second.listGames()).toHaveLength(0)
    expect(second.syncWithFiles()).toBe(1)
    expect(second.listGames()[0]).toMatchObject({ id: runner.id, result: '0-1' })
  })

  it('drops a game from the index when its file has gone', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    s.saveGame(runner.snapshot(), runner.transcripts())
    rmSync(join(s.gamesDir, `${fileStem(runner.snapshot())}.json`))
    s.syncWithFiles()
    expect(s.listGames()).toHaveLength(0)
  })

  it('marks a game left running as stopped', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    const midGame: GameSnapshot = {
      ...runner.snapshot(),
      status: 'running',
      result: undefined,
      termination: undefined
    }
    s.saveGame(midGame, runner.transcripts())
    expect(s.closeAbandoned()).toBe(1)
    expect(s.listGames()[0]).toMatchObject({
      status: 'interrupted',
      termination: 'aborted',
      rated: false
    })
  })

  it('deletes a game and its files', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    s.saveGame(runner.snapshot(), runner.transcripts())
    s.deleteGame(runner.id)
    expect(s.listGames()).toHaveLength(0)
    expect(readdirSync(s.gamesDir)).toHaveLength(0)
  })

  it('keeps settings', () => {
    const s = store()
    expect(s.getSetting('prices', [])).toEqual([])
    s.setSetting('prices', [{ model: 'x', price: { input: 1, output: 2 } }])
    s.setSetting('prices', [{ model: 'y', price: { input: 3, output: 4 } }])
    expect(s.getSetting('prices', [])).toEqual([{ model: 'y', price: { input: 3, output: 4 } }])
  })
})

describe('toPgn', () => {
  it('writes the headers, the moves and the result', async () => {
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    const pgn = toPgn(runner.snapshot())
    expect(pgn).toContain('[Event "AI Chess: Test opening"]')
    expect(pgn).toContain('[Date "2026.11.28"]')
    expect(pgn).toContain('[Result "0-1"]')
    expect(pgn).toContain('[Termination "checkmate"]')
    expect(pgn.trim().endsWith('1. f3 e5 2. g4 Qh4# 0-1')).toBe(true)
  })

  it('stops at an illegal move that was let stand', async () => {
    const config = {
      white: modelSeat(),
      black: modelSeat(),
      illegalPolicy: { mode: 'ask' as const },
      commentary: false,
      maxPlies: 2,
      stepMode: false
    }
    const runner = new GameRunner(config, {
      w: new ScriptedPlayer(config.white, ['e4']),
      b: new ScriptedPlayer(config.black, ['Qh4'])
    })
    runner.onChange((s) => {
      if (s.status === 'awaiting-illegal-decision') runner.decideIllegal({ action: 'play' })
    })
    const pgn = toPgn(await runner.run())
    expect(pgn).toContain('1. e4\n{ Black played the illegal move Qd8-h4, which was let stand.')
    expect(pgn).not.toContain('Qd8-h4 1/2')
  })

  it('reads back as the same game in the JSON file', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    s.saveGame(runner.snapshot(), runner.transcripts())
    const stem = fileStem(runner.snapshot())
    const stored = JSON.parse(readFileSync(join(s.gamesDir, `${stem}.json`), 'utf8'))
    expect(stored.version).toBe(1)
    expect(stored.game.moves).toHaveLength(4)
    expect(stored.transcripts).toEqual({ w: [], b: [] })
  })
})

describe('fixes found in review', () => {
  it('keeps the series in the game file, so a rebuilt index still has it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aichess-store-'))
    const first = store(dir)
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    first.saveGame(runner.snapshot(), runner.transcripts(), 'series-1')
    // A later save that names no series must not drop it.
    first.saveGame(runner.snapshot(), runner.transcripts())
    expect(first.loadGame(runner.id)?.seriesId).toBe('series-1')
    first.close()
    open.length = 0
    for (const name of readdirSync(dir)) {
      if (name.startsWith('aichess.db')) rmSync(join(dir, name))
    }
    const second = store(dir)
    second.syncWithFiles()
    expect(second.listGames()[0].seriesId).toBe('series-1')
  })

  it('numbers PGN moves from the starting position', async () => {
    const config = {
      white: modelSeat(),
      black: modelSeat(),
      illegalPolicy: { mode: 'auto' as const, retries: 0 },
      commentary: false,
      maxPlies: 2,
      stepMode: false,
      startFen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 17'
    }
    const runner = new GameRunner(config, {
      w: new ScriptedPlayer(config.white, ['Nc3']),
      b: new ScriptedPlayer(config.black, ['Nf6'])
    })
    const pgn = toPgn(await runner.run())
    expect(pgn).toContain('[SetUp "1"]')
    expect(pgn.trim().endsWith('17... Nf6 18. Nc3 1/2-1/2')).toBe(true)
  })
})

describe('a crash between writing a game file and updating the index', () => {
  it('does not mark a game that finished as abandoned', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    const final = runner.snapshot()
    // The index still holds the game as running; the file then gets the finished game.
    s.saveGame(
      { ...final, status: 'running', result: undefined, termination: undefined },
      runner.transcripts()
    )
    const path = join(s.gamesDir, `${fileStem(final)}.json`)
    writeFileSync(path, JSON.stringify({ version: 1, game: final, transcripts: { w: [], b: [] } }))

    expect(s.closeAbandoned()).toBe(0)
    expect(s.loadGame(runner.id)?.game).toMatchObject({ status: 'finished', result: '0-1' })
    expect(s.listGames()[0]).toMatchObject({ status: 'finished', result: '0-1', rated: true })
  })
})

describe('series, and what games have cost', () => {
  const state = (id: string, createdAt: number): SeriesState => ({
    id,
    createdAt,
    status: 'running',
    spentUsd: 0,
    games: [],
    config: {
      name: `Series ${id}`,
      competitors: [modelSeat({ model: 'a' }), modelSeat({ model: 'b' })],
      gamesPerPairing: 2,
      illegalRetries: 3,
      commentary: false,
      maxPlies: 200
    }
  })

  it('keeps series, newest first, and replaces one saved again', () => {
    const s = store()
    s.saveSeries(state('one', 1000))
    s.saveSeries(state('two', 2000))
    s.saveSeries({ ...state('one', 1000), status: 'finished' })
    expect(s.listSeries().map((x) => `${x.id}:${x.status}`)).toEqual([
      'two:running',
      'one:finished'
    ])
    s.deleteSeries('two')
    expect(s.listSeries()).toHaveLength(1)
  })

  it('works out what each competitor’s finished games have cost on average', async () => {
    const s = store()
    const first = await played(['f3', 'g4'], ['e5', 'Qh4'])
    const second = await played(['f3', 'g4'], ['e5', 'Qh4'])
    s.saveGame(first.snapshot(), first.transcripts())
    s.saveGame(second.snapshot(), second.transcripts())
    const history = s.costHistory()
    // Each side made two moves at $0.002 in each of the two games.
    expect(history.get(first.snapshot().white.key)).toEqual({ games: 2, averageUsd: 0.004 })
    expect(history.get(first.snapshot().black.key)?.games).toBe(2)
  })

  it('rebuilds the index of games when it was made by an older version, keeping series and settings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aichess-store-'))
    const first = store(dir)
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    first.saveGame(runner.snapshot(), runner.transcripts())
    first.saveSeries(state('kept', 1000))
    first.setSetting('kept', true)
    first.close()
    open.length = 0

    // Make the database look as an older version left it.
    const old = new DatabaseSync(join(dir, 'aichess.db'))
    old.exec("UPDATE meta SET value = '1' WHERE key = 'schema'; DELETE FROM games;")
    old.close()

    const second = store(dir)
    expect(second.listGames()).toHaveLength(1)
    expect(second.listGames()[0]).toMatchObject({ id: runner.id, result: '0-1' })
    expect(second.listSeries()).toHaveLength(1)
    expect(second.getSetting('kept', false)).toBe(true)
  })
})

describe('a large library', () => {
  it('lists every game, not just the newest few hundred', async () => {
    const s = store()
    const runner = await played(['f3', 'g4'], ['e5', 'Qh4'])
    const game = runner.snapshot()
    for (let i = 0; i < 520; i++) {
      s.saveGame(
        { ...game, id: `game-${String(i).padStart(4, '0')}`, createdAt: i },
        runner.transcripts()
      )
    }
    const listed = s.listGames()
    expect(listed).toHaveLength(520)
    // Newest first, and the oldest is still there to be found.
    expect(listed[0].id).toBe('game-0519')
    expect(listed[519].id).toBe('game-0000')
  }, 60_000)
})
