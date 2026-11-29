import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { START_FEN, gameAccuracy, type MoveRecord } from '@shared/types'
import { forceMove } from '../core/board'
import { playLine } from '../core/rules'
import { Analyst, type Searcher } from './analyst'
import {
  accuracyOf,
  classOf,
  finalEval,
  fromSideToMove,
  judgeMove,
  winPercentFromCp
} from './judge'
import { EnginePlayer, EngineService, locateEngine } from './service'
import { UciEngine, parseEloRange, parseInfo, type SearchResult } from './uci'

describe('reading the engine', () => {
  it('reads a score in centipawns and its depth', () => {
    expect(parseInfo('info depth 18 seldepth 24 score cp 34 nodes 1000 pv e2e4 e7e5')).toEqual({
      cp: 34,
      depth: 18,
      bound: false
    })
  })

  it('reads a mate score, and marks a bound as a guess', () => {
    expect(parseInfo('info depth 30 score mate -3 pv a1a2')).toMatchObject({ mate: -3, depth: 30 })
    expect(parseInfo('info depth 12 score cp 50 lowerbound nodes 9')).toMatchObject({ bound: true })
  })

  it('ignores lines with no score', () => {
    expect(parseInfo('info depth 5 currmove e2e4 currmovenumber 1')).toBeNull()
    expect(parseInfo('bestmove e2e4 ponder e7e5')).toBeNull()
  })

  it('reads how weak the engine can be made', () => {
    expect(
      parseEloRange([
        'option name Threads type spin default 1 min 1 max 1024',
        'option name UCI_Elo type spin default 1320 min 1320 max 3190'
      ])
    ).toEqual({ min: 1320, max: 3190 })
    expect(
      parseEloRange(['option name Hash type spin default 16 min 1 max 33554432'])
    ).toBeUndefined()
  })
})

describe('judging a move', () => {
  it('turns centipawns into a winning chance', () => {
    expect(winPercentFromCp(0)).toBe(50)
    expect(winPercentFromCp(100)).toBeCloseTo(59.1, 1)
    expect(winPercentFromCp(-100)).toBeCloseTo(40.9, 1)
    expect(winPercentFromCp(1000)).toBeGreaterThan(97)
  })

  it('turns a score for the side to move into White’s view', () => {
    expect(fromSideToMove({ cp: 80 }, 'w')).toMatchObject({ cp: 80 })
    expect(fromSideToMove({ cp: 80 }, 'b')).toMatchObject({ cp: -80 })
    expect(fromSideToMove({ mate: 2 }, 'b')).toMatchObject({ mate: -2, win: 0 })
    expect(fromSideToMove({ mate: 2 }, 'w')).toMatchObject({ mate: 2, win: 100 })
  })

  it('knows how a finished game stands', () => {
    expect(finalEval('0-1', true)).toEqual({ win: 0, mate: 0, depth: 0 })
    expect(finalEval('1/2-1/2', false)).toMatchObject({ win: 50, cp: 0 })
  })

  it('scores a move by the winning chance it gave away', () => {
    expect(accuracyOf(60, 60)).toBeCloseTo(100, 0)
    expect(accuracyOf(60, 70)).toBeCloseTo(100, 0) // a move that improved things loses nothing
    expect(accuracyOf(60, 30)).toBeLessThan(30)
  })

  it('names the size of an error', () => {
    expect(classOf(0, true)).toBe('best')
    expect(classOf(4, false)).toBe('good')
    expect(classOf(12, false)).toBe('inaccuracy')
    expect(classOf(22, false)).toBe('mistake')
    expect(classOf(45, false)).toBe('blunder')
  })

  it('judges from the mover’s side, whichever colour moved', () => {
    const before = { win: 50, cp: 0, bestMove: 'g8f6', depth: 12 }
    const after = { win: 85, cp: 480, depth: 12 }
    // White's chance rose from 50 to 85: Black, who moved, gave away 35 points.
    const black = judgeMove('b', 'a7a6', before, after)
    expect(black).toMatchObject({ win: 85, cp: 480, bestMove: 'g8f6', class: 'blunder' })
    expect(black.winLoss).toBeCloseTo(35)
    // The same change made by White is a gain, and loses nothing.
    expect(judgeMove('w', 'e2e4', before, after)).toMatchObject({ winLoss: 0, class: 'good' })
    expect(judgeMove('b', 'g8f6', before, before).class).toBe('best')
  })

  it('averages each side’s accuracy, leaving the opening out', () => {
    const accuracy = gameAccuracy([
      { color: 'w', source: 'opening', eval: { win: 50, accuracy: 10 } },
      { color: 'w', source: 'player', eval: { win: 50, accuracy: 90 } },
      { color: 'w', source: 'player', eval: { win: 50, accuracy: 70 } },
      { color: 'b', source: 'player' }
    ])
    expect(accuracy).toEqual({ w: 80, b: undefined })
  })
})

function movesOf(sans: string[]): MoveRecord[] {
  let fen = START_FEN
  return playLine(START_FEN, sans).map((move, index) => {
    const record: MoveRecord = {
      ply: index + 1,
      color: index % 2 === 0 ? 'w' : 'b',
      san: move.san,
      uci: move.uci,
      fenBefore: fen,
      fenAfter: move.fenAfter,
      legal: true,
      source: 'player',
      attempts: []
    }
    fen = move.fenAfter
    return record
  })
}

/** An engine that scores every position the same, for the side to move, and counts its calls. */
function fakeEngine(result: Partial<SearchResult> = {}): { searcher: Searcher; fens: string[] } {
  const fens: string[] = []
  return {
    fens,
    searcher: {
      search: async (fen) => {
        fens.push(fen)
        return { cp: 30, bestMove: 'e2e4', depth: 10, ...result }
      }
    }
  }
}

describe('Analyst', () => {
  it('judges a move from the positions before and after it', async () => {
    const { searcher, fens } = fakeEngine()
    const analyst = new Analyst(async () => searcher, { movetimeMs: 10 })
    const [e4] = movesOf(['e4'])
    const verdict = await analyst.judge(e4)
    expect(fens).toHaveLength(2)
    // +30 for Black to move is -30 from White's side.
    expect(verdict).toMatchObject({ cp: -30, bestMove: 'e2e4', bestSan: 'e4', class: 'best' })
    expect(verdict!.win).toBeCloseTo(winPercentFromCp(-30))
  })

  it('asks about each position once', async () => {
    const { searcher, fens } = fakeEngine()
    const analyst = new Analyst(async () => searcher, { movetimeMs: 10 })
    const moves = movesOf(['e4', 'e5', 'Nf3'])
    for (const move of moves) await analyst.judge(move)
    // Four positions in all: the start and one after each move.
    expect(fens).toHaveLength(4)
  })

  it('knows a mate without asking the engine', async () => {
    const { searcher, fens } = fakeEngine()
    const analyst = new Analyst(async () => searcher, { movetimeMs: 10 })
    const mate = movesOf(['f3', 'e5', 'g4', 'Qh4#'])[3]
    const verdict = await analyst.judge(mate)
    expect(verdict).toMatchObject({ win: 0, mate: 0 })
    expect(fens).toEqual([mate.fenBefore])
  })

  it('gives the position after an illegal move no verdict on the move itself', async () => {
    const { searcher } = fakeEngine()
    const analyst = new Analyst(async () => searcher, { movetimeMs: 10 })
    const fenAfter = forceMove(START_FEN, { from: 'g1', to: 'e5' })!
    const verdict = await analyst.judge({
      ...movesOf(['e4'])[0],
      san: 'Ng1-e5',
      uci: 'g1e5',
      fenAfter,
      legal: false
    })
    expect(verdict).toMatchObject({ cp: -30 })
    expect(verdict!.class).toBeUndefined()
  })

  it('has nothing to say about a position no game can reach', async () => {
    const { searcher, fens } = fakeEngine()
    const analyst = new Analyst(async () => searcher, { movetimeMs: 10 })
    // White to move with Black's king already attacked.
    expect(await analyst.evaluate('4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1')).toBeNull()
    expect(fens).toHaveLength(0)
  })

  it('tries again later when the engine fails', async () => {
    let calls = 0
    const analyst = new Analyst(
      async () => ({
        search: async () => {
          if (++calls === 1) throw new Error('the engine stopped')
          return { cp: 10, bestMove: 'e2e4', depth: 8 }
        }
      }),
      { movetimeMs: 10 }
    )
    expect(await analyst.evaluate(START_FEN)).toBeNull()
    await new Promise((resolve) => setImmediate(resolve))
    expect(await analyst.evaluate(START_FEN)).toMatchObject({ cp: 10 })
  })
})

describe('locateEngine', () => {
  it('finds nothing where there is no engine', () => {
    expect(locateEngine([join('no', 'such', 'folder')])).toBeNull()
    expect(new EngineService(null).analyst).toBeNull()
    expect(new EngineService(null).player({ route: 'stockfish' })).toBeNull()
  })
})

// The engine itself is downloaded by `npm run engine` and is not in the repository, so these
// run only where it has been set up.
const enginePath = locateEngine([join(process.cwd(), 'engines')])
const withEngine = enginePath && existsSync(enginePath) ? describe : describe.skip

withEngine('the real engine', () => {
  it('starts, says what it is and how weak it can play, and finds a mate in one', async () => {
    const engine = await UciEngine.start(enginePath!, { Threads: 1, Hash: 16 })
    try {
      expect(engine.name).toMatch(/Stockfish/)
      expect(engine.eloRange?.min).toBeGreaterThan(0)
      // White mates with Qh5-f7... here a simpler one: the back-rank mate Ra8.
      const found = await engine.search('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', { depth: 8 })
      expect(found.bestMove).toBe('a1a8')
      expect(found.mate).toBe(1)
    } finally {
      engine.quit()
    }
  }, 30_000)

  it('reports scores of rising depth as it looks, and stops when told to', async () => {
    const engine = await UciEngine.start(enginePath!, { Threads: 1, Hash: 16 })
    try {
      const depths: number[] = []
      const stop = new AbortController()
      const found = await engine.search(
        START_FEN,
        { movetimeMs: 20_000 },
        stop.signal,
        undefined,
        (score) => {
          depths.push(score.depth)
          if (score.depth >= 8) stop.abort()
        }
      )
      expect(depths.length).toBeGreaterThan(3)
      expect([...depths].sort((a, b) => a - b)).toEqual(depths)
      expect(found.line?.length).toBeGreaterThan(0)
    } finally {
      engine.quit()
    }
  }, 30_000)

  it('plays a legal move as an opponent of limited strength', async () => {
    const player = new EnginePlayer({ route: 'stockfish', elo: 1320, moveTimeMs: 100 }, enginePath!)
    try {
      const answer = await player.requestMove(
        { color: 'w', fen: START_FEN, moves: [], legal: [] },
        new AbortController().signal
      )
      expect(answer.moveText).toMatch(/^[a-h][1-8][a-h][1-8]$/)
    } finally {
      await player.dispose()
    }
  }, 30_000)

  it('reports itself through the service', async () => {
    const service = new EngineService(enginePath)
    try {
      expect(await service.status()).toMatchObject({ found: true, eloMin: 1320, eloMax: 3190 })
    } finally {
      service.quit()
    }
  }, 30_000)
})

describe('a move that draws the game by repetition', () => {
  it('is judged as the draw it made, however the position looks', async () => {
    // The engine thinks White is winning by a mile before and after.
    const { searcher } = fakeEngine({ cp: 900 })
    const analyst = new Analyst(async () => searcher, { movetimeMs: 10 })
    const [e4] = movesOf(['e4'])

    const asPlayed = await analyst.judge(e4)
    expect(asPlayed!.win).toBeLessThan(5) // +9 for Black to move: White is lost

    const asADraw = await analyst.judge(e4, undefined, true)
    expect(asADraw).toMatchObject({ win: 50, cp: 0 })
    // White had a winning position and its move ended the game level: that is a blunder.
    expect(asADraw!.class).toBe('blunder')
    expect(asADraw!.winLoss).toBeGreaterThan(40)
  })
})

describe('changing how long the engine looks', () => {
  it('looks again at a position it only knows from a shorter look', async () => {
    const limits: (number | undefined)[] = []
    const searcher: Searcher = {
      search: async (_fen, limit) => {
        limits.push(limit.movetimeMs)
        return { cp: 30, bestMove: 'e2e4', depth: 10 }
      }
    }
    const analyst = new Analyst(async () => searcher, { movetimeMs: 100 })
    const [e4] = movesOf(['e4'])
    await analyst.judge(e4)
    await analyst.judge(e4)
    // Two positions, each asked about once.
    expect(limits).toEqual([100, 100])

    analyst.setMovetime(900)
    await analyst.judge(e4)
    expect(limits).toEqual([100, 100, 900, 900])

    // What was found at the earlier setting is still known, if it is asked for again.
    analyst.setMovetime(100)
    await analyst.judge(e4)
    expect(limits).toHaveLength(4)
  })
})
