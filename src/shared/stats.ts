// Rankings and statistics, worked out from the games in the library.

import {
  competitorKey,
  competitorOf,
  isLlmRoute,
  isRated,
  type Color,
  type GameSnapshot,
  type SeatSpec,
  type Termination
} from './types'
import { rateAll, START_RATING, type RatedGame } from './ratings'

export interface CompetitorStats {
  key: string
  label: string
  spec: SeatSpec
  /** Glicko-2 rating and its deviation, from rated games only. */
  rating: number
  deviation: number
  /** True for a yardstick whose rating is given, not earned: an engine limited to a strength. */
  fixed: boolean
  /** Rated games, which are what the results below count. */
  rated: number
  won: number
  drawn: number
  lost: number
  whitePoints: number
  whiteGames: number
  blackPoints: number
  blackGames: number
  /** Every finished game played here, rated or not: what the figures below are taken over. */
  games: number
  /** Moves it made itself, leaving out openings and moves made for it. */
  moves: number
  /** Answers that were not legal moves. */
  illegalAnswers: number
  /** Games it lost by running out of retries. */
  forfeits: number
  /** Games in which it gave at least one illegal answer. */
  gamesWithIllegal: number
  /** In those games, the average number of its own moves before the first illegal answer. */
  movesBeforeFirstIllegal?: number
  /** The average accuracy of its moves, where the engine has judged them. */
  accuracy?: number
  judgedMoves: number
  inaccuracies: number
  mistakes: number
  blunders: number
  thinkingMs: number
  inputTokens: number
  outputTokens: number
  costUsd: number
}

export interface HeadToHead {
  a: string
  b: string
  aWins: number
  draws: number
  bWins: number
}

export interface StatsReport {
  competitors: CompetitorStats[]
  headToHead: HeadToHead[]
  /** Finished games played here. */
  games: number
  rated: number
  endings: Partial<Record<Termination, number>>
}

function blank(seat: SeatSpec, label: string): CompetitorStats {
  return {
    key: competitorKey(seat),
    label,
    spec: seat,
    rating: START_RATING.rating,
    deviation: START_RATING.deviation,
    fixed: false,
    rated: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    whitePoints: 0,
    whiteGames: 0,
    blackPoints: 0,
    blackGames: 0,
    games: 0,
    moves: 0,
    illegalAnswers: 0,
    forfeits: 0,
    gamesWithIllegal: 0,
    judgedMoves: 0,
    inaccuracies: 0,
    mistakes: 0,
    blunders: 0,
    thinkingMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0
  }
}

/**
 * Rankings and statistics from a set of games, oldest first. Results and ratings count only
 * games that are rated; how a competitor played (illegal answers, accuracy, time, cost) is
 * taken over every finished game it played here, since those tell as much whether or not the
 * result counted. Games brought in from PGN files, and people, are left out.
 */
export function computeStats(games: GameSnapshot[]): StatsReport {
  const table = new Map<string, CompetitorStats>()
  const pairs = new Map<string, HeadToHead>()
  const fixed = new Map<string, number>()
  const ratedGames: RatedGame[] = []
  const accuracySum = new Map<string, number>()
  const beforeIllegalSum = new Map<string, number>()
  const endings: Partial<Record<Termination, number>> = {}
  let finished = 0

  const ordered = [...games].sort((x, y) => x.createdAt - y.createdAt)
  for (const game of ordered) {
    if (game.status !== 'finished' || game.flags.imported) continue
    if (game.white.spec.route === 'human' || game.black.spec.route === 'human') continue
    finished++
    if (game.termination) endings[game.termination] = (endings[game.termination] ?? 0) + 1

    const row = (color: Color): CompetitorStats => {
      const seat = competitorOf(game, color)
      let found = table.get(seat.key)
      if (!found) {
        found = blank(seat.spec, seat.label)
        table.set(seat.key, found)
        if (seat.spec.route === 'stockfish' && seat.spec.elo) fixed.set(seat.key, seat.spec.elo)
      }
      return found
    }
    const white = row('w')
    const black = row('b')

    for (const color of ['w', 'b'] as Color[]) {
      const stats = color === 'w' ? white : black
      const seat = color === 'w' ? game.white : game.black
      stats.games++
      // The whole of what the seat cost, talk with it included: that is what was spent.
      stats.costUsd += seat.costUsd

      // Time and tokens are added up from the moves and the answers that led to them, not
      // from the seat's totals, which also hold any conversation with the model.
      const spent = (answer: {
        durationMs?: number
        usage?: { inputTokens: number; outputTokens: number }
      }): void => {
        stats.thinkingMs += answer.durationMs ?? 0
        stats.inputTokens += answer.usage?.inputTokens ?? 0
        stats.outputTokens += answer.usage?.outputTokens ?? 0
      }

      let own = 0
      let firstIllegalAfter: number | undefined
      for (const move of game.moves) {
        if (move.color !== color) continue
        // Illegal answers belong to whoever gave them, even when the move that followed was
        // made for it by the admin.
        if (move.attempts.length) {
          stats.illegalAnswers += move.attempts.length
          firstIllegalAfter ??= own
          for (const attempt of move.attempts) {
            // An illegal answer that was let stand is the move itself: it is one answer,
            // recorded in both places, and its time and tokens are counted with the move.
            if (attempt.outcome === 'played-anyway' && move.source === 'player') continue
            spent(attempt)
          }
        }
        if (move.source !== 'player') continue
        own++
        stats.moves++
        spent(move)
        const verdict = move.eval
        if (verdict?.accuracy !== undefined) {
          stats.judgedMoves++
          accuracySum.set(stats.key, (accuracySum.get(stats.key) ?? 0) + verdict.accuracy)
        }
        if (verdict?.class === 'inaccuracy') stats.inaccuracies++
        if (verdict?.class === 'mistake') stats.mistakes++
        if (verdict?.class === 'blunder') stats.blunders++
      }
      // The turn a game was forfeited on has its illegal answers, but no move.
      if (game.unplayedAttempts?.color === color) {
        stats.illegalAnswers += game.unplayedAttempts.attempts.length
        for (const attempt of game.unplayedAttempts.attempts) spent(attempt)
        firstIllegalAfter ??= own
        stats.forfeits++
      }
      if (firstIllegalAfter !== undefined) {
        stats.gamesWithIllegal++
        beforeIllegalSum.set(stats.key, (beforeIllegalSum.get(stats.key) ?? 0) + firstIllegalAfter)
      }
    }

    // A game a competitor played against itself has no result worth counting for it.
    if (!isRated(game) || !game.result || white === black) continue
    const whiteScore = game.result === '1-0' ? 1 : game.result === '0-1' ? 0 : 0.5
    ratedGames.push({ white: white.key, black: black.key, whiteScore })
    white.rated++
    black.rated++
    white.whiteGames++
    black.blackGames++
    white.whitePoints += whiteScore
    black.blackPoints += 1 - whiteScore
    if (whiteScore === 0.5) {
      white.drawn++
      black.drawn++
    } else {
      const [winner, loser] = whiteScore === 1 ? [white, black] : [black, white]
      winner.won++
      loser.lost++
    }

    // One record for each pair, whichever of them had White.
    const [a, b] = white.key < black.key ? [white.key, black.key] : [black.key, white.key]
    const pairKey = `${a}\n${b}`
    const pair = pairs.get(pairKey) ?? { a, b, aWins: 0, draws: 0, bWins: 0 }
    const aScore = a === white.key ? whiteScore : 1 - whiteScore
    if (aScore === 1) pair.aWins++
    else if (aScore === 0) pair.bWins++
    else pair.draws++
    pairs.set(pairKey, pair)
  }

  const ratings = rateAll(ratedGames, fixed)
  for (const stats of table.values()) {
    const rating = ratings.get(stats.key)
    const known = fixed.get(stats.key)
    if (rating) {
      stats.rating = rating.rating
      stats.deviation = rating.deviation
      stats.fixed = rating.fixed === true
    } else if (known !== undefined) {
      // A yardstick with no rated game yet still has its rating.
      stats.rating = known
      stats.deviation = 0
      stats.fixed = true
    }
    if (stats.judgedMoves) stats.accuracy = (accuracySum.get(stats.key) ?? 0) / stats.judgedMoves
    if (stats.gamesWithIllegal) {
      stats.movesBeforeFirstIllegal =
        (beforeIllegalSum.get(stats.key) ?? 0) / stats.gamesWithIllegal
    }
  }

  return {
    competitors: [...table.values()].sort(
      (x, y) => y.rating - x.rating || y.rated - x.rated || x.label.localeCompare(y.label)
    ),
    headToHead: [...pairs.values()],
    games: finished,
    rated: ratedGames.length,
    endings
  }
}

export interface RatingMove {
  rating: number
  deviation: number
}

/** What a game did to the ratings of the two who played it. */
export interface RatingChange {
  white: { before: RatingMove; after: RatingMove }
  black: { before: RatingMove; after: RatingMove }
}

/**
 * What a game did to the ratings: worked out with it and without it. Null for a game that does
 * not count, or that a competitor played against itself.
 */
export function ratingChange(games: GameSnapshot[], id: string): RatingChange | null {
  const game = games.find((g) => g.id === id)
  if (!game || !isRated(game)) return null
  const keys = { white: competitorOf(game, 'w').key, black: competitorOf(game, 'b').key }
  if (keys.white === keys.black) return null
  const after = computeStats(games)
  const before = computeStats(games.filter((g) => g.id !== id))
  const of = (report: StatsReport, key: string): RatingMove => {
    const found = report.competitors.find((c) => c.key === key)
    if (found) return { rating: found.rating, deviation: found.deviation }
    // Its first game. A yardstick had its rating before it; anyone else starts where all do.
    const known = after.competitors.find((c) => c.key === key)
    return known?.fixed
      ? { rating: known.rating, deviation: known.deviation }
      : { rating: START_RATING.rating, deviation: START_RATING.deviation }
  }
  if (!after.competitors.some((c) => c.key === keys.white)) return null
  return {
    white: { before: of(before, keys.white), after: of(after, keys.white) },
    black: { before: of(before, keys.black), after: of(after, keys.black) }
  }
}

/** Whether a competitor is a model, as opposed to an engine or the random mover. */
export function isModel(stats: CompetitorStats): boolean {
  return isLlmRoute(stats.spec.route)
}
