// Who plays whom, in what order, in a series.

import { isLlmRoute, type GameConfig } from '@shared/types'
import { competitorKey } from '@shared/types'
import { isPaidSeat, type SeriesConfig, type SeriesEstimate, type SeriesGame } from '@shared/series'
import { playLine } from '../core/rules'
import { START_FEN } from '@shared/types'

/** Refuses a series that could not be played, with the reason in words. */
export function checkSeries(config: SeriesConfig): void {
  if (!config.name.trim()) throw new Error('Give the series a name.')
  if (config.competitors.length < 2) throw new Error('A series needs at least two competitors.')
  const keys = config.competitors.map(competitorKey)
  const twice = keys.find((key, index) => keys.indexOf(key) !== index)
  if (twice)
    throw new Error('The same competitor is in the series twice. Each one must differ in some way.')
  for (const seat of config.competitors) {
    if (seat.route === 'human')
      throw new Error('A person cannot be in a series: it runs without anyone watching.')
    if (isLlmRoute(seat.route) && !seat.model) throw new Error('A competitor has no model chosen.')
  }
  if (!(config.gamesPerPairing >= 1 && config.gamesPerPairing <= 200)) {
    throw new Error('Each pair must play between 1 and 200 games.')
  }
  if (!(config.illegalRetries >= 0)) throw new Error('The number of retries cannot be negative.')
  if (!(config.maxPlies >= 1)) throw new Error('The move cap must be at least 1.')
  if (config.budgetUsd !== undefined && !(config.budgetUsd > 0)) {
    throw new Error('The spending cap must be more than nothing.')
  }
  for (const opening of config.openings ?? []) {
    try {
      playLine(START_FEN, opening.moves)
    } catch (error) {
      throw new Error(
        `The opening "${opening.name}" has a move the rules do not allow: ${(error as Error).message}`,
        { cause: error }
      )
    }
  }
}

/**
 * Every game of the series, in the order they are played. Each round has every pair meet
 * once; the colours swap from round to round, so over two rounds each pair has played both
 * ways. With openings, each opening is used for two rounds running, so both sides get it.
 */
export function schedule(config: SeriesConfig): SeriesGame[] {
  const games: SeriesGame[] = []
  const players = config.competitors
  const openings = config.openings ?? []
  for (let round = 0; round < config.gamesPerPairing; round++) {
    const opening = openings.length ? openings[Math.floor(round / 2) % openings.length] : undefined
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        // Which of a pair starts with White alternates between pairs too, so nobody has
        // White against everyone in the same round.
        const firstHasWhite = (round + i + j) % 2 === 1
        const [white, black] = firstHasWhite ? [players[i], players[j]] : [players[j], players[i]]
        games.push({
          index: games.length,
          round: round + 1,
          white,
          black,
          opening,
          status: 'pending'
        })
      }
    }
  }
  return games
}

/** The settings of one game of a series. */
export function gameConfig(config: SeriesConfig, game: SeriesGame): GameConfig {
  return {
    white: game.white,
    black: game.black,
    openingMoves: game.opening?.moves,
    openingName: game.opening?.name,
    illegalPolicy: { mode: 'auto', retries: config.illegalRetries },
    commentary: config.commentary,
    maxPlies: config.maxPlies,
    stepMode: false
  }
}

/** What each competitor has cost per game so far, by its key. */
export type CostHistory = Map<string, { games: number; averageUsd: number }>

/** How many games a series is, and what it is likely to cost in API calls. */
export function estimate(config: SeriesConfig, history: CostHistory): SeriesEstimate {
  const games = schedule(config)
  const paidSeats = config.competitors.filter(isPaidSeat)
  if (!paidSeats.length) return { games: games.length, paid: false, basedOn: 0, unknown: [] }

  const unknown = paidSeats.filter((seat) => !history.get(competitorKey(seat))).map(competitorKey)
  let total = 0
  let basedOn = 0
  for (const game of games) {
    for (const seat of [game.white, game.black]) {
      const past = isPaidSeat(seat) ? history.get(competitorKey(seat)) : undefined
      if (past) total += past.averageUsd
    }
  }
  for (const seat of paidSeats) basedOn += history.get(competitorKey(seat))?.games ?? 0
  return {
    games: games.length,
    paid: true,
    // With nothing known about any paid seat there is no figure worth showing.
    estimateUsd: unknown.length === paidSeats.length ? undefined : total,
    basedOn,
    unknown
  }
}
