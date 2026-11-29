import { describe, expect, it } from 'vitest'
import { START_FEN, type GameSnapshot, type MoveRecord, type SeatSpec } from './types'
import {
  barView,
  comparePlacements,
  evalGraph,
  materialLead,
  pieceWords,
  piecesTaken,
  readPlacement,
  soundFor,
  whyNoRecall
} from './display'
import { OPENINGS, findOpening } from './openings'
import { START_RATING, afterGame, expectedScore, fixedRating, rateAll } from './ratings'
import { DEFAULT_SETTINGS, cleanSettings, effectivePrices, reanalysisMs } from './settings'
import { computeStats, ratingChange } from './stats'
import { competitorKey, competitorLabel } from './types'
import { playLine } from '../main/core/rules'

/** A move as the graph and the bar see it: judged when a winning chance is given. */
const judged = (ply: number, win?: number, over: Partial<MoveRecord> = {}): MoveRecord => ({
  ply,
  color: ply % 2 ? 'w' : 'b',
  san: 'Nf3',
  uci: 'g1f3',
  fenBefore: START_FEN,
  fenAfter: START_FEN,
  legal: true,
  source: 'player',
  attempts: [],
  ...(win === undefined ? {} : { eval: { win } }),
  ...over
})

describe('the graph of the engine’s view', () => {
  it('has nothing in it before any move is judged', () => {
    expect(evalGraph([], 100, 40)).toEqual({ points: [], runs: [] })
    expect(evalGraph([judged(1), judged(2)], 100, 40)).toEqual({ points: [], runs: [] })
  })

  it('ends under the last judged move, not at the far corner', () => {
    const { runs } = evalGraph(
      [judged(1, 50), judged(2, 75), judged(3), judged(4), judged(5)],
      100,
      40
    )
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ from: 0, to: 25 })
    expect(runs[0].area).toBe('0.00,40.00 0.00,20.00 25.00,10.00 25.00,40.00')
  })

  it('starts where the judging starts, and leaves a gap where it has one', () => {
    const { runs, points } = evalGraph(
      [judged(1), judged(2, 50), judged(3, 50), judged(4), judged(5, 50), judged(6, 50)],
      100,
      40
    )
    expect(points.map((p) => p.ply)).toEqual([2, 3, 5, 6])
    expect(runs.map((r) => [r.from, r.to])).toEqual([
      [20, 40],
      [80, 100]
    ])
  })

  it('gives a lone judged move some width, inside the graph', () => {
    const { runs } = evalGraph([judged(1), judged(2, 50), judged(3)], 100, 40)
    expect(runs).toEqual([expect.objectContaining({ from: 25, to: 75 })])
    const only = evalGraph([judged(1, 50)], 100, 40)
    expect(only.points[0].x).toBe(0)
    expect(only.runs[0]).toMatchObject({ from: 0, to: 50 })
  })
})

describe('the engine’s bar', () => {
  const game = (moves: MoveRecord[], startFen = START_FEN): Parameters<typeof barView>[0] => ({
    moves,
    startFen
  })

  it('shows the move on show when that has been judged', () => {
    expect(barView(game([judged(1, 60)]), 1)).toEqual({ eval: { win: 60 }, held: false })
  })

  it('holds the last figure while the move on show waits', () => {
    const moves = [judged(1, 60), judged(2), judged(3)]
    expect(barView(game(moves), 3)).toEqual({ eval: { win: 60 }, held: true })
  })

  it('starts level from the usual position, and shows nothing from one of its own', () => {
    expect(barView(game([]), 0)).toMatchObject({ eval: { win: 50 }, held: false })
    expect(barView(game([judged(1)]), 1)).toMatchObject({ eval: { win: 50 }, held: true })
    expect(barView(game([judged(1)], '8/8/4k3/8/8/4K3/4P3/8 w - - 0 1'), 1)).toBeUndefined()
  })

  it('shows nothing after an illegal move it could not judge', () => {
    const moves = [judged(1, 60), judged(2, undefined, { legal: false }), judged(3)]
    expect(barView(game(moves), 2)).toBeUndefined()
    expect(barView(game(moves), 3)).toBeUndefined()
  })
})

describe('the sound a change makes', () => {
  const at = (
    moves: MoveRecord[],
    over: Partial<GameSnapshot> = {}
  ): Parameters<typeof soundFor>[1] => ({ status: 'running', moves, ...over })
  const quiet = judged(1)
  const capture = judged(2, undefined, {
    san: 'exd5',
    fenBefore: START_FEN,
    fenAfter: START_FEN.replace('pppppppp', 'ppp1pppp')
  })

  it('tells a move from a capture and a check', () => {
    expect(soundFor(at([]), at([quiet]))).toBe('move')
    expect(soundFor(at([quiet]), at([quiet, capture]))).toBe('capture')
    expect(soundFor(at([]), at([judged(1, undefined, { san: 'Qh5+' })]))).toBe('check')
    expect(soundFor(at([quiet]), at([quiet]))).toBeNull()
    // A move taken back, and a game seen for the first time, make none.
    expect(soundFor(at([quiet]), at([]))).toBeNull()
    expect(soundFor(undefined, at([quiet]))).toBeNull()
  })

  it('chimes when the admin is needed, and at an end they did not bring about', () => {
    const asking = at([], { status: 'awaiting-illegal-decision' })
    expect(soundFor(at([]), asking)).toBe('wants')
    expect(soundFor(asking, asking)).toBeNull()
    const capped = at([], { status: 'paused', capped: true })
    expect(soundFor(at([]), capped)).toBe('wants')
    expect(soundFor(capped, capped)).toBeNull()
    expect(soundFor(at([]), at([], { status: 'waiting-for-limit' }))).toBe('wants')
    expect(soundFor(at([]), at([], { status: 'finished', termination: 'checkmate' }))).toBe('end')
    expect(soundFor(at([]), at([], { status: 'interrupted', termination: 'aborted' }))).toBeNull()
    // Each game of a series ends without a word; its limits are still news.
    expect(
      soundFor(at([]), at([], { status: 'finished', termination: 'checkmate' }), true)
    ).toBeNull()
    expect(soundFor(at([]), at([], { status: 'waiting-for-limit' }), true)).toBe('wants')
  })
})

describe('where a model believes the pieces are', () => {
  const start = START_FEN.split(' ')[0]

  it('is read out of its answer, whatever is round it', () => {
    expect(readPlacement(`FEN: ${START_FEN}`)).toBe(start)
    expect(readPlacement(`I think it is \`${start}\`, with White to move.`)).toBe(start)
    // The last one given is the one it settled on.
    expect(readPlacement(`8/8/8/8/8/8/8/8 or rather ${start}`)).toBe(start)
  })

  it('is not read out of something that is not a board', () => {
    expect(readPlacement('I have lost track.')).toBeUndefined()
    expect(readPlacement('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP')).toBeUndefined()
    expect(readPlacement('rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR')).toBeUndefined()
    expect(readPlacement('rnbqkbnr/ppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')).toBeUndefined()
    // Something longer that holds a board is not that board.
    expect(readPlacement(`FEN: ${start}Q w KQkq - 0 1`)).toBeUndefined()
    expect(readPlacement('8/8/8/8/8/8/8/8/8')).toBeUndefined()
    expect(readPlacement(`x${start}`)).toBeUndefined()
  })

  it('is compared with the board square by square, and on nothing else', () => {
    expect(comparePlacements(START_FEN, start)).toEqual([])
    // The same pieces with another side to move and no castling is the same board.
    expect(comparePlacements(`${start} b - - 4 9`, start)).toEqual([])
    const moved = START_FEN.replace('PPPPPPPP/RNBQKBNR', 'PPPP1PPP/RNBQKBNR').replace(
      '/8/8/8/8/',
      '/8/8/4P3/8/'
    )
    expect(comparePlacements(moved, start)).toEqual([
      { square: 'e4', real: 'P', believed: null },
      { square: 'e2', real: null, believed: 'P' }
    ])
    expect(pieceWords('n')).toBe('a black knight')
    expect(pieceWords('K')).toBe('a white king')
    expect(pieceWords(null)).toBe('nothing')
  })

  it('cannot be asked while its answer is not on the board yet', () => {
    const blind = model('a')
    const played = game(blind, blind, undefined, { status: 'running', turn: 'w' }, [{}, {}])
    expect(whyNoRecall(played, 'w')).toBeNull()
    expect(whyNoRecall({ ...played, holding: true }, 'w')).toContain('has not been played yet')
    expect(whyNoRecall({ ...played, holding: true }, 'b')).toBeNull()
    const thinking = { color: 'w' as const, since: 1 }
    expect(whyNoRecall({ ...played, thinking }, 'w')).toContain('Wait until it has moved')
    expect(whyNoRecall({ ...played, thinking }, 'b')).toBeNull()
    const pendingIllegal = {
      color: 'w' as const,
      moveText: 'Qh5',
      reason: 'not-legal' as const,
      attemptNumber: 1
    }
    expect(whyNoRecall({ ...played, pendingIllegal }, 'w')).toContain('has not been played yet')
  })

  it('can be asked only of a model playing blind that has moved', () => {
    const blind = model('a')
    const played = game(blind, { ...model('b'), infoLevel: 'board' }, '1-0', {}, [{}, {}])
    expect(whyNoRecall(played, 'w')).toBeNull()
    expect(whyNoRecall(played, 'b')).toContain('nothing to remember')
    expect(whyNoRecall(game(blind, blind, '1-0', {}, [{}]), 'b')).toContain('not made a move')
    expect(whyNoRecall(game(blind, blind, '1-0', {}, [{ source: 'opening' }]), 'w')).toContain(
      'not made a move'
    )
  })
})

describe('what has been taken', () => {
  const played = (sans: string[], startFen = START_FEN): MoveRecord[] => {
    let fen = startFen
    return playLine(startFen, sans).map((move, index) => {
      const record = judged(index + 1, undefined, {
        color: fen.split(' ')[1] === 'b' ? 'b' : 'w',
        fenBefore: fen,
        fenAfter: move.fenAfter
      })
      fen = move.fenAfter
      return record
    })
  }

  it('counts each side’s captures up to the move on show', () => {
    const moves = played(['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qxg2', 'Bxg2'])
    expect(piecesTaken(moves, 3)).toEqual({ w: ['p'], b: [] })
    expect(piecesTaken(moves, 7)).toEqual({ w: ['q', 'p'], b: ['p', 'p'] })
    expect(materialLead(moves[6].fenAfter)).toBe(8)
    expect(materialLead(START_FEN)).toBe(0)
  })

  it('counts a pawn taken in passing, and does not count one that became a queen as taken', () => {
    expect(piecesTaken(played(['e4', 'a6', 'e5', 'd5', 'exd6']), 5)).toEqual({ w: ['p'], b: [] })
    const start = '1n2k3/P7/8/8/8/8/8/4K3 w - - 0 1'
    expect(piecesTaken(played(['axb8=Q+'], start), 1)).toEqual({ w: ['n'], b: [] })
    expect(piecesTaken(played(['a8=Q'], start), 1)).toEqual({ w: [], b: [] })
  })
})

describe('the openings', () => {
  it('are all lines the rules allow', () => {
    for (const opening of OPENINGS) {
      expect(() => playLine(START_FEN, opening.moves), opening.name).not.toThrow()
    }
  })

  it('have names that are all different, and can be found by name', () => {
    const names = OPENINGS.map((o) => o.name)
    expect(new Set(names).size).toBe(names.length)
    expect(findOpening('Ruy Lopez')?.moves.slice(0, 3)).toEqual(['e4', 'e5', 'Nf3'])
    expect(findOpening('No such opening')).toBeUndefined()
    expect(findOpening(undefined)).toBeUndefined()
  })
})

describe('Glicko-2 ratings', () => {
  it('raise a rating after a win over a weaker player, and make it surer', () => {
    const player = { rating: 1500, deviation: 200, volatility: 0.06 }
    const after = afterGame(player, { rating: 1400, deviation: 30, volatility: 0.06 }, 1)
    expect(after.rating).toBeGreaterThan(1500)
    expect(after.rating).toBeLessThan(1600)
    expect(after.deviation).toBeLessThan(200)
  })

  it('lower it more for losing to a weaker player than it raised it for winning', () => {
    const player = { rating: 1500, deviation: 200, volatility: 0.06 }
    const weaker = { rating: 1400, deviation: 30, volatility: 0.06 }
    const gained = afterGame(player, weaker, 1).rating - 1500
    const lost = 1500 - afterGame(player, weaker, 0).rating
    expect(lost).toBeGreaterThan(gained)
  })

  it('expect an even game between equals, and favour the stronger', () => {
    expect(expectedScore(START_RATING, START_RATING)).toBeCloseTo(0.5)
    const strong = { ...START_RATING, rating: 1900 }
    expect(expectedScore(strong, START_RATING)).toBeGreaterThan(0.7)
  })

  it('move the winner up and the loser down by the same amount between equals', () => {
    const winner = afterGame(START_RATING, START_RATING, 1)
    const loser = afterGame(START_RATING, START_RATING, 0)
    expect(winner.rating - 1500).toBeCloseTo(1500 - loser.rating)
    expect(winner.rating).toBeGreaterThan(1600)
    expect(winner.deviation).toBeLessThan(350)
  })

  it('leave a rating unmoved by a draw between equals, but surer', () => {
    const drawn = afterGame(START_RATING, START_RATING, 0.5)
    expect(drawn.rating).toBeCloseTo(1500)
    expect(drawn.deviation).toBeLessThan(350)
  })

  it('never move a fixed rating', () => {
    const yardstick = fixedRating(1320)
    expect(afterGame(yardstick, START_RATING, 0)).toBe(yardstick)
  })

  it('rate a list of games in order, pulling a player towards a yardstick it beats', () => {
    const games = Array.from({ length: 10 }, () => ({
      white: 'model',
      black: 'engine',
      whiteScore: 1
    }))
    const ratings = rateAll(games, new Map([['engine', 2000]]))
    expect(ratings.get('engine')).toMatchObject({ rating: 2000, fixed: true })
    expect(ratings.get('model')!.rating).toBeGreaterThan(2000)
    // Ten games in, the rating is much surer than at the start.
    expect(ratings.get('model')!.deviation).toBeLessThan(200)
  })
})

const model = (name: string): SeatSpec => ({
  route: 'anthropic-api',
  model: name,
  effort: 'low',
  infoLevel: 'blind'
})

let clock = 0
function game(
  white: SeatSpec,
  black: SeatSpec,
  result: GameSnapshot['result'],
  over: Partial<GameSnapshot> = {},
  moves: Partial<MoveRecord>[] = []
): GameSnapshot {
  const seat = (spec: SeatSpec): GameSnapshot['white'] => ({
    spec,
    key: competitorKey(spec),
    label: competitorLabel(spec),
    costUsd: 0.01,
    thinkingMs: 2000,
    illegalAttempts: 0,
    usage: { inputTokens: 100, outputTokens: 10 }
  })
  return {
    id: `g${++clock}`,
    createdAt: clock,
    status: 'finished',
    result,
    termination: 'checkmate',
    flags: {},
    white: seat(white),
    black: seat(black),
    moves: moves.map((m, index) => ({
      ply: index + 1,
      color: index % 2 === 0 ? 'w' : 'b',
      san: 'x',
      uci: 'a1a2',
      fenBefore: START_FEN,
      fenAfter: START_FEN,
      legal: true,
      source: 'player',
      attempts: [],
      ...m
    })) as MoveRecord[],
    chat: [],
    ...over
  } as GameSnapshot
}

describe('computeStats', () => {
  const a = model('a')
  const b = model('b')

  it('counts results by rated games, and by colour', () => {
    const report = computeStats([game(a, b, '1-0'), game(b, a, '1/2-1/2'), game(a, b, '0-1')])
    const [first, second] = [
      report.competitors.find((c) => c.key === competitorKey(a))!,
      report.competitors.find((c) => c.key === competitorKey(b))!
    ]
    expect(first).toMatchObject({
      rated: 3,
      won: 1,
      drawn: 1,
      lost: 1,
      whiteGames: 2,
      whitePoints: 1
    })
    expect(second).toMatchObject({
      rated: 3,
      won: 1,
      drawn: 1,
      lost: 1,
      blackGames: 2,
      blackPoints: 1
    })
    expect(report).toMatchObject({ games: 3, rated: 3 })
    expect(report.endings).toEqual({ checkmate: 3 })
  })

  it('ranks the competitor that keeps winning above the one that keeps losing', () => {
    const report = computeStats(Array.from({ length: 6 }, () => game(a, b, '1-0')))
    expect(report.competitors.map((c) => c.spec.model)).toEqual(['a', 'b'])
    expect(report.competitors[0].rating).toBeGreaterThan(report.competitors[1].rating)
  })

  it('leaves games that do not count out of results, but keeps how they were played', () => {
    const bent = game(a, b, '1-0', { flags: { illegalPlayed: true } })
    const report = computeStats([bent])
    const first = report.competitors.find((c) => c.key === competitorKey(a))!
    expect(first).toMatchObject({ rated: 0, won: 0, games: 1, costUsd: 0.01 })
    expect(report).toMatchObject({ games: 1, rated: 0 })
  })

  it('leaves out unfinished games, imported games and games with a person', () => {
    const report = computeStats([
      game(a, b, undefined, { status: 'interrupted' }),
      game(a, b, '1-0', { flags: { imported: true } }),
      game(a, { route: 'human', name: 'Someone' }, '1-0')
    ])
    expect(report.competitors).toHaveLength(0)
    expect(report.games).toBe(0)
  })

  it('counts illegal answers, forfeits and how long a model lasted before its first', () => {
    const attempt = { moveText: 'Qh5', reason: 'not-legal' as const, outcome: 'retried' as const }
    const lasted = game(a, b, '1-0', {}, [
      {},
      {},
      {},
      {},
      { attempts: [attempt, attempt] } // White's third move, after two clean ones
    ])
    const forfeited = game(a, b, '0-1', {
      termination: 'illegal-move-forfeit',
      unplayedAttempts: { color: 'w', attempts: [{ ...attempt, outcome: 'forfeited' }] }
    })
    const first = computeStats([lasted, forfeited]).competitors.find(
      (c) => c.key === competitorKey(a)
    )!
    expect(first).toMatchObject({ illegalAnswers: 3, forfeits: 1, gamesWithIllegal: 2, moves: 3 })
    // Two moves before the first illegal answer in one game, none in the other.
    expect(first.movesBeforeFirstIllegal).toBe(1)
  })

  it('keeps a model that was asked for its reasons apart, in old games and new', () => {
    const withReasons: SeatSpec = { ...a, commentary: true }
    const before = game(a, b, '1-0', { config: { commentary: true } as GameSnapshot['config'] })
    const since = game(withReasons, { ...b, commentary: true }, '1-0', {
      config: { commentary: false } as GameSnapshot['config']
    })
    const without = game(a, b, '0-1', {
      config: { commentary: false } as GameSnapshot['config']
    })
    const report = computeStats([before, since, without])
    const of = (seat: SeatSpec): number | undefined =>
      report.competitors.find((c) => c.key === competitorKey(seat))?.games
    expect(of(withReasons)).toBe(2)
    expect(of(a)).toBe(1)
    const found = report.competitors.find((c) => c.key === competitorKey(withReasons))!
    expect(found.label).toContain('with reasons')
    // Every key from before it was part of one is unchanged.
    expect(competitorKey({ ...a, commentary: false })).toBe(competitorKey(a))
    expect(competitorKey(withReasons)).toBe(`${competitorKey(a)}:reasons`)
  })

  it('says what a game did to the ratings', () => {
    const first = game(a, b, '1-0', { id: 'one' })
    const second = game(a, b, '1-0', { id: 'two', createdAt: 2 })
    const change = ratingChange([first, second], 'two')!
    expect(change.white.after.rating).toBeGreaterThan(change.white.before.rating)
    expect(change.black.after.rating).toBeLessThan(change.black.before.rating)
    // With no other game, each side started where everyone does.
    expect(ratingChange([first], 'one')!.white.before).toEqual({ rating: 1500, deviation: 350 })
    expect(
      ratingChange([game(a, b, '1-0', { id: 'x', flags: { interfered: true } })], 'x')
    ).toBeNull()
    expect(ratingChange([game(a, a, '1-0', { id: 'x' })], 'x')).toBeNull()
    expect(ratingChange([first], 'no such game')).toBeNull()
    // A yardstick had its rating before its first game, and has it still.
    const engine: SeatSpec = { route: 'stockfish', elo: 1320 }
    const against = ratingChange([game(a, engine, '1-0', { id: 'e' })], 'e')!
    expect(against.black).toEqual({
      before: { rating: 1320, deviation: 0 },
      after: { rating: 1320, deviation: 0 }
    })
  })

  it('averages accuracy over the moves the engine judged, and counts the errors', () => {
    const report = computeStats([
      game(a, b, '1-0', {}, [
        { eval: { win: 60, accuracy: 90, class: 'good' } },
        { eval: { win: 80, accuracy: 20, class: 'blunder' } },
        { eval: { win: 80, accuracy: 70, class: 'inaccuracy' } },
        {},
        { source: 'opening', eval: { win: 50, accuracy: 0 } } // not its own move: left out
      ])
    ])
    const first = report.competitors.find((c) => c.key === competitorKey(a))!
    expect(first).toMatchObject({ judgedMoves: 2, inaccuracies: 1, moves: 2 })
    expect(first.accuracy).toBe(80)
    const second = report.competitors.find((c) => c.key === competitorKey(b))!
    expect(second).toMatchObject({ blunders: 1, accuracy: 20 })
  })

  it('gives an engine limited to a strength that strength as a fixed rating', () => {
    const engine: SeatSpec = { route: 'stockfish', elo: 1320 }
    const report = computeStats([game(a, engine, '1-0'), game(engine, a, '0-1')])
    const yardstick = report.competitors.find((c) => c.spec.route === 'stockfish')!
    expect(yardstick).toMatchObject({ rating: 1320, fixed: true, deviation: 0 })
    expect(report.competitors[0].spec.model).toBe('a')
    expect(report.competitors[0].rating).toBeGreaterThan(1320)
  })

  it('keeps one head-to-head record for each pair, whichever had White', () => {
    const report = computeStats([game(a, b, '1-0'), game(b, a, '1-0'), game(a, b, '1/2-1/2')])
    expect(report.headToHead).toHaveLength(1)
    const pair = report.headToHead[0]
    const aWins = pair.a === competitorKey(a) ? pair.aWins : pair.bWins
    const bWins = pair.a === competitorKey(a) ? pair.bWins : pair.aWins
    expect({ aWins, bWins, draws: pair.draws }).toEqual({ aWins: 1, bWins: 1, draws: 1 })
  })
})

describe('edges found in review', () => {
  const a = model('a')
  const b = model('b')
  const attempt = {
    moveText: 'Qh5',
    reason: 'not-legal' as const,
    outcome: 'retried' as const,
    durationMs: 400,
    usage: { inputTokens: 30, outputTokens: 3 }
  }

  it('leave a rating alone when a competitor plays itself', () => {
    const ratings = rateAll([{ white: 'same', black: 'same', whiteScore: 1 }])
    expect(ratings.size).toBe(0)
    const report = computeStats([game(a, a, '1-0')])
    const only = report.competitors[0]
    expect(only).toMatchObject({ rated: 0, won: 0, lost: 0, rating: 1500 })
    expect(report.headToHead).toHaveLength(0)
    // It still played, and how it played is still counted.
    expect(only.games).toBe(2)
  })

  it('count illegal answers that ended with the admin making the move', () => {
    const report = computeStats([
      game(a, b, '1-0', { flags: { adminAltered: true } }, [
        { source: 'admin', attempts: [attempt] } // White's move, made by hand after its illegal answer
      ])
    ])
    const first = report.competitors.find((c) => c.key === competitorKey(a))!
    expect(first).toMatchObject({ illegalAnswers: 1, gamesWithIllegal: 1, moves: 0 })
    expect(first.movesBeforeFirstIllegal).toBe(0)
  })

  it('take time and tokens from the moves, not from talk with the model', () => {
    const played = game(a, b, '1-0', {}, [
      { durationMs: 1000, usage: { inputTokens: 100, outputTokens: 10 }, attempts: [attempt] },
      {}
    ])
    // The seat's own totals are far larger: a long conversation was had after the game.
    played.white.usage = { inputTokens: 90_000, outputTokens: 9_000 }
    played.white.thinkingMs = 600_000
    played.white.costUsd = 2
    const first = computeStats([played]).competitors.find((c) => c.key === competitorKey(a))!
    expect(first).toMatchObject({ moves: 1, thinkingMs: 1400, inputTokens: 130, outputTokens: 13 })
    // What was spent is what was spent, talk included.
    expect(first.costUsd).toBe(2)
  })
})

describe('settings', () => {
  const builtIn = [
    { model: 'a', price: { input: 1, output: 2 } },
    { model: 'b', price: { input: 3, output: 4 } }
  ]

  it('put the admin’s prices first and drop the built-in ones they replace', () => {
    const own = [{ model: 'b', price: { input: 30, output: 40 } }]
    expect(effectivePrices(own, builtIn).map((r) => `${r.model}:${r.price.input}`)).toEqual([
      'b:30',
      'a:1'
    ])
    expect(effectivePrices([], builtIn)).toEqual(builtIn)
  })

  it('fall back to the defaults for anything missing or out of range', () => {
    expect(cleanSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(cleanSettings({ analysisMs: 5 }).analysisMs).toBe(DEFAULT_SETTINGS.analysisMs)
    expect(cleanSettings({ analysisMs: 1234.6 }).analysisMs).toBe(1235)
    expect(cleanSettings({ claudeCommand: '  C:/tools/claude.exe ' }).claudeCommand).toBe(
      'C:/tools/claude.exe'
    )
  })

  it('keep only prices that name a model and are not negative', () => {
    const cleaned = cleanSettings({
      prices: [
        { model: ' gpt-x ', price: { input: 1, output: 2, cachedInput: 0.1 } },
        { model: '', price: { input: 1, output: 2 } },
        { model: 'bad', price: { input: -1, output: 2 } },
        { model: 'plain', price: { input: 0, output: 0 } }
      ]
    })
    expect(cleaned.prices).toEqual([
      { model: 'gpt-x', price: { input: 1, output: 2, cachedInput: 0.1 } },
      { model: 'plain', price: { input: 0, output: 0 } }
    ])
  })
})

describe('an illegal answer that was let stand', () => {
  it('has its time and tokens counted once, and is still an illegal answer', () => {
    const answer = { durationMs: 900, usage: { inputTokens: 200, outputTokens: 20 } }
    const stood = game(model('a'), model('b'), '1-0', { flags: { illegalPlayed: true } }, [
      {
        legal: false,
        ...answer,
        attempts: [{ moveText: 'Qh5', reason: 'not-legal', outcome: 'played-anyway', ...answer }]
      }
    ])
    const first = computeStats([stood]).competitors.find(
      (c) => c.key === competitorKey(model('a'))
    )!
    expect(first).toMatchObject({
      illegalAnswers: 1,
      moves: 1,
      thinkingMs: 900,
      inputTokens: 200,
      outputTokens: 20
    })
  })

  it('still counts an earlier answer that was refused before the one let stand', () => {
    const refused = { durationMs: 500, usage: { inputTokens: 100, outputTokens: 10 } }
    const answer = { durationMs: 900, usage: { inputTokens: 200, outputTokens: 20 } }
    const stood = game(model('a'), model('b'), '1-0', { flags: { illegalPlayed: true } }, [
      {
        legal: false,
        ...answer,
        attempts: [
          { moveText: 'Ne5', reason: 'not-legal', outcome: 'retried', ...refused },
          { moveText: 'Qh5', reason: 'not-legal', outcome: 'played-anyway', ...answer }
        ]
      }
    ])
    const first = computeStats([stood]).competitors.find(
      (c) => c.key === competitorKey(model('a'))
    )!
    expect(first).toMatchObject({ illegalAnswers: 2, thinkingMs: 1400, inputTokens: 300 })
  })
})

describe('analysing a game again', () => {
  it('always looks for longer than a move got while the game was played', () => {
    expect(reanalysisMs(DEFAULT_SETTINGS.analysisMs)).toBe(1200)
    expect(reanalysisMs(50)).toBe(1200)
    for (const live of [400, 1200, 5000, 60_000]) {
      expect(reanalysisMs(live)).toBeGreaterThan(live)
    }
  })
})
