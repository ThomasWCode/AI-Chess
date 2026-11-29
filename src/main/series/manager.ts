// Runs series: starts each game in turn, keeps the score, and stops to wait for the admin
// when something needs them, such as a spending cap reached or a game that failed.

import { randomUUID } from 'node:crypto'
import { asPlayed, isRated, type GameConfig, type GameSnapshot, type Outcome } from '@shared/types'
import {
  seriesWithSeatCommentary,
  type SeriesConfig,
  type SeriesEstimate,
  type SeriesState
} from '@shared/series'
import { checkSeries, estimate, gameConfig, schedule, type CostHistory } from './schedule'

export interface SeriesDeps {
  /** Where series are kept between runs of the app. */
  load: () => SeriesState[]
  save: (state: SeriesState) => void
  remove: (id: string) => void
  costHistory: () => CostHistory
  /** What a game has cost so far, by its id; undefined when the game is not on record. */
  gameCost: (gameId: string) => number | undefined
  startGame: (config: GameConfig, seriesId: string) => Outcome<string>
  abortGame: (gameId: string) => void
  onUpdate: (state: SeriesState) => void
  now?: () => number
}

function money(usd: number): string {
  return `$${usd.toFixed(2)}`
}

export class SeriesManager {
  private readonly all = new Map<string, SeriesState>()
  private readonly now: () => number

  constructor(private readonly deps: SeriesDeps) {
    this.now = deps.now ?? Date.now
    for (const state of deps.load()) {
      // A series from before each seat said whether it is asked for its reasoning.
      for (const game of state.games) {
        game.white = asPlayed(state.config, game.white)
        game.black = asPlayed(state.config, game.black)
      }
      state.config = seriesWithSeatCommentary(state.config)
      // Whatever was being played when the app closed never finished: it is played again.
      // What it had already spent was real, though, and nothing has counted it yet: the
      // spending is only added up when a game ends. It is counted here, once, before the
      // game's id is let go.
      let recovered = false
      for (const game of state.games) {
        if (game.status === 'playing') {
          if (game.gameId) state.spentUsd += deps.gameCost(game.gameId) ?? 0
          game.status = 'pending'
          game.gameId = undefined
          recovered = true
        }
      }
      if (recovered && state.status !== 'running') deps.save(state)
      if (state.status === 'running') {
        state.status = 'paused'
        state.note = 'The app was closed while this series was running. Resume it to carry on.'
        deps.save(state)
      }
      this.all.set(state.id, state)
    }
  }

  list(): SeriesState[] {
    return [...this.all.values()].sort((a, b) => b.createdAt - a.createdAt)
  }

  get(id: string): SeriesState | undefined {
    return this.all.get(id)
  }

  estimate(asked: SeriesConfig): Outcome<SeriesEstimate> {
    const config = seriesWithSeatCommentary(asked)
    try {
      checkSeries(config)
      return { ok: true, value: estimate(config, this.deps.costHistory()) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  start(asked: SeriesConfig): Outcome<string> {
    const config = seriesWithSeatCommentary(asked)
    try {
      checkSeries(config)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    const state: SeriesState = {
      id: randomUUID(),
      config,
      createdAt: this.now(),
      status: 'running',
      games: schedule(config),
      spentUsd: 0
    }
    this.all.set(state.id, state)
    this.changed(state)
    this.next(state)
    return { ok: true, value: state.id }
  }

  private changed(state: SeriesState): void {
    this.deps.save(state)
    this.deps.onUpdate(state)
  }

  /** Starts the next game, if the series is running and none is being played. */
  private next(state: SeriesState): void {
    if (state.status !== 'running') return
    if (state.games.some((game) => game.status === 'playing')) return
    const game = state.games.find((g) => g.status === 'pending')
    if (!game) {
      state.status = 'finished'
      state.note = undefined
      return this.changed(state)
    }
    const started = this.deps.startGame(gameConfig(state.config, game), state.id)
    if (!started.ok) {
      // Nothing was played, so the game stays to be played once the cause is put right.
      state.status = 'paused'
      state.note = `A game could not start: ${started.error} Put that right and resume.`
      return this.changed(state)
    }
    game.status = 'playing'
    game.gameId = started.value
    game.note = undefined
    this.changed(state)
  }

  /** Told by the game manager whenever a game of a series ends. */
  gameFinished(game: GameSnapshot, seriesId: string | undefined): void {
    const state = seriesId ? this.all.get(seriesId) : undefined
    const entry = state?.games.find((g) => g.gameId === game.id)
    if (!state || !entry) return

    const cost = game.white.costUsd + game.black.costUsd
    state.spentUsd += cost
    entry.costUsd = cost
    if (game.status === 'finished') {
      entry.status = 'done'
      entry.result = game.result
      entry.termination = game.termination
      entry.rated = isRated(game)
    } else if (state.status === 'stopped') {
      entry.status = 'failed'
      entry.note = 'The series was stopped.'
    } else {
      // An error, not a result. Playing on would most likely fail the same way game after
      // game, so the series waits; the game is played again when it is resumed.
      entry.status = 'pending'
      entry.gameId = undefined
      entry.note = game.statusNote ?? 'The game stopped without a result.'
      state.status = 'paused'
      state.note = `${entry.note} Put that right and resume: the game will be played again.`
      return this.changed(state)
    }

    const left = state.games.some((g) => g.status === 'pending')
    if (!left && state.status !== 'stopped') {
      // Every game is played, so the series is over, whether or not it was paused meanwhile:
      // a pause asked for during the last game has nothing left to hold back.
      state.status = 'finished'
      state.note = undefined
      return this.changed(state)
    }
    const cap = state.config.budgetUsd
    if (state.status === 'running' && left && cap !== undefined && state.spentUsd >= cap) {
      state.status = 'paused'
      state.note = `The spending cap of ${money(cap)} was reached (${money(state.spentUsd)} spent). Raise it to carry on.`
      return this.changed(state)
    }
    this.changed(state)
    this.next(state)
  }

  /**
   * Told when a game that had already ended costs more than was counted for it: a model was
   * talked to afterwards. The difference is added to the series' spending, so the cap is
   * measured against what was really spent.
   */
  gameCostChanged(game: GameSnapshot, seriesId: string | undefined): void {
    const state = seriesId ? this.all.get(seriesId) : undefined
    const entry = state?.games.find((g) => g.gameId === game.id)
    // A game still being played is counted when it ends, not here.
    if (!state || !entry || entry.status === 'playing') return
    const cost = game.white.costUsd + game.black.costUsd
    const more = cost - (entry.costUsd ?? 0)
    if (more <= 0) return
    entry.costUsd = cost
    state.spentUsd += more
    const cap = state.config.budgetUsd
    const waiting = state.status === 'running' && !state.games.some((g) => g.status === 'playing')
    if (waiting && cap !== undefined && state.spentUsd >= cap) {
      state.status = 'paused'
      state.note = `The spending cap of ${money(cap)} was reached (${money(state.spentUsd)} spent). Raise it to carry on.`
    }
    this.changed(state)
  }

  /** No new game is started; the one being played goes on to its end. */
  pause(id: string): Outcome {
    const state = this.all.get(id)
    if (!state) return { ok: false, error: 'That series does not exist.' }
    if (state.status === 'running') {
      state.status = 'paused'
      state.note = 'Paused by you.'
      this.changed(state)
    }
    return { ok: true }
  }

  /** Carries on. A new spending cap can be given, for a series that stopped at its old one. */
  resume(id: string, budgetUsd?: number): Outcome {
    const state = this.all.get(id)
    if (!state) return { ok: false, error: 'That series does not exist.' }
    if (state.status !== 'paused') return { ok: false, error: 'That series is not paused.' }
    if (budgetUsd !== undefined) state.config.budgetUsd = budgetUsd
    const cap = state.config.budgetUsd
    if (cap !== undefined && state.spentUsd >= cap) {
      return {
        ok: false,
        error: `It has spent ${money(state.spentUsd)}, which is at or over its cap of ${money(cap)}. Raise the cap to carry on.`
      }
    }
    state.status = 'running'
    state.note = undefined
    this.changed(state)
    this.next(state)
    return { ok: true }
  }

  /** Ends the series now, stopping the game being played. */
  stop(id: string): Outcome {
    const state = this.all.get(id)
    if (!state) return { ok: false, error: 'That series does not exist.' }
    if (state.status === 'finished' || state.status === 'stopped') return { ok: true }
    state.status = 'stopped'
    state.note = 'Stopped by you.'
    const playing = state.games.find((game) => game.status === 'playing')
    this.changed(state)
    if (playing?.gameId) this.deps.abortGame(playing.gameId)
    return { ok: true }
  }

  /** Forgets a series. Its games stay in the library. */
  remove(id: string): Outcome {
    const state = this.all.get(id)
    if (!state) return { ok: true }
    if (state.status === 'running' || state.games.some((game) => game.status === 'playing')) {
      return { ok: false, error: 'Stop the series before deleting it.' }
    }
    this.all.delete(id)
    this.deps.remove(id)
    return { ok: true }
  }
}
