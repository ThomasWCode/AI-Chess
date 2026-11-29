// A series: many games between two or more competitors, queued and played without watching.

import {
  asPlayed,
  competitorKey,
  competitorLabel,
  type GameResult,
  type SeatSpec,
  type Termination
} from './types'

export interface SeriesConfig {
  name: string
  /** Two or more. Every pair of them meets. */
  competitors: SeatSpec[]
  /** How many games each pair plays, colours swapping from game to game. */
  gamesPerPairing: number
  /** Illegal answers a model is allowed per turn before it forfeits. A series never stops to ask. */
  illegalRetries: number
  /** Until 1.4.0, whether the models were asked for their reasoning. Each seat says so now. */
  commentary: boolean
  maxPlies: number
  /** The series pauses when its API spend reaches this many dollars. */
  budgetUsd?: number
  /** Openings the games start from, used in turn. Each pair plays every opening from both sides. */
  openings?: { name: string; moves: string[] }[]
}

/** A series' settings with each competitor saying for itself whether it is asked for its reasoning. */
export function seriesWithSeatCommentary(config: SeriesConfig): SeriesConfig {
  return {
    ...config,
    competitors: config.competitors.map((seat) => asPlayed(config, seat)),
    commentary: false
  }
}

export interface SeriesGame {
  /** The order of play. */
  index: number
  /** Which round of the series: every pair meets once in each round. */
  round: number
  white: SeatSpec
  black: SeatSpec
  opening?: { name: string; moves: string[] }
  status: 'pending' | 'playing' | 'done' | 'failed'
  gameId?: string
  result?: GameResult
  termination?: Termination
  /** Whether the game counts for ratings. */
  rated?: boolean
  costUsd?: number
  /** Why a game failed. */
  note?: string
}

export type SeriesStatus = 'running' | 'paused' | 'finished' | 'stopped'

export interface SeriesState {
  id: string
  config: SeriesConfig
  createdAt: number
  status: SeriesStatus
  /** Why it is paused, in words. */
  note?: string
  games: SeriesGame[]
  /** What the series has spent on API calls so far, in dollars. */
  spentUsd: number
}

export interface Standing {
  key: string
  label: string
  played: number
  won: number
  drawn: number
  lost: number
  points: number
}

/** The table of a series so far: a win is one point, a draw half. Games with no result are left out. */
export function standings(state: SeriesState): Standing[] {
  const table = new Map<string, Standing>()
  const row = (seat: SeatSpec): Standing => {
    const key = competitorKey(seat)
    let found = table.get(key)
    if (!found) {
      found = { key, label: competitorLabel(seat), played: 0, won: 0, drawn: 0, lost: 0, points: 0 }
      table.set(key, found)
    }
    return found
  }
  for (const seat of state.config.competitors) row(seat)
  for (const game of state.games) {
    if (game.status !== 'done' || !game.result) continue
    const white = row(game.white)
    const black = row(game.black)
    white.played++
    black.played++
    if (game.result === '1/2-1/2') {
      white.drawn++
      black.drawn++
      white.points += 0.5
      black.points += 0.5
    } else {
      const [winner, loser] = game.result === '1-0' ? [white, black] : [black, white]
      winner.won++
      winner.points += 1
      loser.lost++
    }
  }
  return [...table.values()].sort(
    (a, b) => b.points - a.points || b.won - a.won || a.label.localeCompare(b.label)
  )
}

export interface SeriesEstimate {
  games: number
  /** Whether any seat is billed per call. */
  paid: boolean
  /** The likely API cost, from what these competitors' earlier games cost. */
  estimateUsd?: number
  /** How many earlier games the estimate rests on. */
  basedOn: number
  /** Paid competitors with no earlier games to judge by. */
  unknown: string[]
}

export function isPaidSeat(seat: SeatSpec): boolean {
  return seat.route === 'anthropic-api' || seat.route === 'openai-api'
}
