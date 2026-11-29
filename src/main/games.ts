// The games being played right now. Starts them, passes on what the admin does, saves them
// as they go, and tells the UI about every change.

import { randomUUID } from 'node:crypto'
import {
  type ChatEntry,
  type Color,
  type GameAction,
  type GameConfig,
  type GameSnapshot,
  type GameView,
  type IllegalPolicy,
  type Outcome,
  type SeatSpec,
  type ThinkingText,
  type TranscriptEntry
} from '@shared/types'
import { GameRunner } from './core/gameRunner'
import { inCheck, isValidStartFen, legalDestinations, playLine } from './core/rules'
import { START_FEN, isLlmRoute, withSeatCommentary } from '@shared/types'
import { createPlayer, type PlayerDeps } from './players/factory'
import type { Store } from './store/store'

export interface GameManagerDeps {
  store: Store
  /** Read each time a game starts, so a change in Settings applies to the next game. */
  playerDeps: (config: GameConfig) => PlayerDeps
  onUpdate: (view: GameView) => void
  /** Called with a game's final state. */
  onFinished?: (game: GameSnapshot, seriesId?: string) => void
  /** Called when a game that is already over costs more: a model was talked to after it. */
  onSpentAfterEnd?: (game: GameSnapshot, seriesId?: string) => void
  /** Called with a game as it starts and after every change to it, for the engine to keep up with. */
  onChange?: (game: GameSnapshot, seriesId?: string) => void
  /** Called with each piece of what a model says it is thinking. */
  onThinking?: (piece: Omit<ThinkingText, 'at'>) => void
  /** Called when a game has been deleted. */
  onRemoved?: (id: string) => void
  /** How many of a game's positions the engine has still to look at properly. */
  judging?: (id: string) => number
}

function fail(error: unknown): { ok: false; error: string } {
  return { ok: false, error: error instanceof Error ? error.message : String(error) }
}

export function toView(game: GameSnapshot): GameView {
  const live = game.status !== 'finished' && game.status !== 'interrupted'
  let destinations: Record<string, string[]> = {}
  let check = false
  try {
    if (live) destinations = legalDestinations(game.fen)
    check = inCheck(game.fen)
  } catch {
    // A position no game can reach, after an illegal move was let stand.
  }
  return { game, destinations, check }
}

function checkSeat(seat: SeatSpec, side: string): void {
  if (isLlmRoute(seat.route) && !seat.model) throw new Error(`${side} has no model chosen.`)
}

/** Refuses a game that could not be played, with the reason in words. */
export function checkConfig(config: GameConfig): void {
  checkSeat(config.white, 'White')
  checkSeat(config.black, 'Black')
  const start = config.startFen ?? START_FEN
  const valid = isValidStartFen(start)
  if (!valid.ok) throw new Error(`The starting position is not valid: ${valid.error}`)
  playLine(start, config.openingMoves ?? [])
  if (!(config.maxPlies >= 1)) throw new Error('The move cap must be at least 1.')
  checkPolicy(config.illegalPolicy)
  if (config.budgetUsd !== undefined) checkBudget(config.budgetUsd)
  const pace = config.minMoveMs
  if (pace !== undefined && !(pace >= 0 && pace <= 60_000)) {
    throw new Error('The time for a move must be between 0 and 60 seconds.')
  }
}

function checkBudget(usd: number): void {
  if (!(usd > 0 && Number.isFinite(usd))) {
    throw new Error('The spending cap must be more than nothing.')
  }
}

function checkPolicy(policy: IllegalPolicy): void {
  if (policy.mode === 'auto' && !(policy.retries >= 0)) {
    throw new Error('The number of retries cannot be negative.')
  }
}

export class GameManager {
  private readonly runners = new Map<string, GameRunner>()
  private readonly series = new Map<string, string>()
  private readonly deleted = new Set<string>()

  constructor(private readonly deps: GameManagerDeps) {}

  /** Starts a game and returns its id, or the reason it could not start. */
  start(asked: GameConfig, seriesId?: string): Outcome<string> {
    let runner: GameRunner
    const id = randomUUID()
    const config = withSeatCommentary(asked)
    try {
      checkConfig(config)
      const playerDeps = this.deps.playerDeps(config)
      runner = new GameRunner(
        config,
        {
          w: createPlayer(config.white, 'w', id, playerDeps),
          b: createPlayer(config.black, 'b', id, playerDeps)
        },
        { id }
      )
    } catch (error) {
      return fail(error)
    }

    this.runners.set(id, runner)
    if (seriesId) this.series.set(id, seriesId)
    const save = (game: GameSnapshot): void => {
      if (this.deleted.has(id)) return
      try {
        this.deps.store.saveGame(game, runner.transcripts(), seriesId)
      } catch (error) {
        console.error('Could not save the game:', error instanceof Error ? error.message : error)
      }
    }
    runner.onChange((game) => {
      this.deps.onChange?.(game, seriesId)
      // Read again: the engine may have added a verdict at once, and what is sent last must be
      // the game as it now stands.
      this.deps.onUpdate(this.toView(runner.snapshot()))
    })
    runner.onMove((_move, game) => save(game))
    runner.onThinking((piece) => this.deps.onThinking?.(piece))
    const opening = runner.snapshot()
    save(opening)
    // The moves of an opening are looked at by the engine too, so the graph starts at move one.
    this.deps.onChange?.(opening, seriesId)
    void runner.run().then((game) => {
      save(game)
      this.deps.onFinished?.(game, seriesId)
    })
    return { ok: true, value: id }
  }

  runner(id: string): GameRunner | undefined {
    return this.runners.get(id)
  }

  /** A game with what the window needs, how far behind the engine is included. */
  private toView(game: GameSnapshot): GameView {
    const judging = this.deps.judging?.(game.id)
    return {
      ...toView(game),
      ...(judging ? { judging } : {}),
      ...(this.series.has(game.id) ? { series: true } : {})
    }
  }

  /** Tells the window about a game again, when something beside the game itself has changed. */
  refresh(id: string): void {
    const runner = this.runners.get(id)
    if (runner) this.deps.onUpdate(this.toView(runner.snapshot()))
  }

  /** Saves a game again, after the engine has added to it. */
  resave(id: string): void {
    const runner = this.runners.get(id)
    if (!runner || this.deleted.has(id)) return
    try {
      this.deps.store.saveGame(runner.snapshot(), runner.transcripts(), this.series.get(id))
    } catch (error) {
      console.error('Could not save the game:', error instanceof Error ? error.message : error)
    }
  }

  view(id: string): GameView | null {
    const runner = this.runners.get(id)
    if (runner) return this.toView(runner.snapshot())
    const stored = this.deps.store.loadGame(id)
    return stored ? toView(stored.game) : null
  }

  /** Everything said to and by each model of a game, from memory or from its file. */
  transcript(id: string): Record<Color, TranscriptEntry[]> | null {
    const runner = this.runners.get(id)
    return runner ? runner.transcripts() : (this.deps.store.loadGame(id)?.transcripts ?? null)
  }

  /** Games still being played, newest first. */
  active(): GameView[] {
    return [...this.runners.values()]
      .map((runner) => runner.snapshot())
      .filter((game) => game.status !== 'finished' && game.status !== 'interrupted')
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((game) => this.toView(game))
  }

  act(id: string, action: GameAction): Outcome {
    const runner = this.runners.get(id)
    if (!runner) return { ok: false, error: 'That game is not being played.' }
    try {
      switch (action.type) {
        case 'pause':
          runner.pause()
          break
        case 'resume':
          runner.resume()
          break
        case 'step':
          runner.step()
          break
        case 'set-step-mode':
          runner.setStepMode(action.on)
          break
        case 'cancel-thinking':
          runner.cancelThinking()
          break
        case 'decide-illegal':
          if (!runner.decideIllegal(action.decision)) {
            return { ok: false, error: 'No illegal move is waiting for a decision.' }
          }
          break
        case 'set-illegal-policy':
          checkPolicy(action.policy)
          runner.setIllegalPolicy(action.policy)
          break
        case 'set-budget':
          checkBudget(action.budgetUsd)
          runner.setBudget(action.budgetUsd)
          break
        case 'force-move':
          runner.forceMove(action.move)
          break
        case 'human-move':
          if (!runner.humanMove(action.move))
            return { ok: false, error: 'It is not a person’s turn.' }
          break
        case 'adjudicate':
          runner.adjudicate(action.result)
          break
        case 'abort':
          runner.abort()
          break
        case 'take-back': {
          const taken = runner.takeBack()
          if (!taken.ok) return { ok: false, error: taken.why }
          this.resave(id)
          break
        }
      }
      return { ok: true }
    } catch (error) {
      return fail(error)
    }
  }

  /** Asks a model playing blind where it thinks the pieces are. */
  recall(id: string, color: Color): Promise<Outcome> {
    return this.said(id, (runner) => runner.recall(color))
  }

  chat(id: string, color: Color, message: string, mode: ChatEntry['mode']): Promise<Outcome> {
    return this.said(id, (runner) => runner.chat(color, message, mode))
  }

  /** Something said to a model of a game, which is then saved with it. */
  private async said(id: string, say: (runner: GameRunner) => Promise<unknown>): Promise<Outcome> {
    const runner = this.runners.get(id)
    if (!runner) return { ok: false, error: 'That game is not being played.' }
    try {
      await say(runner)
      this.resave(id)
      // A game that is still being played has its cost counted when it ends. One that is
      // over has been counted already, so whoever keeps a tally is told it has grown.
      const game = runner.snapshot()
      if (game.status === 'finished' || game.status === 'interrupted') {
        this.deps.onSpentAfterEnd?.(game, this.series.get(id))
      }
      return { ok: true }
    } catch (error) {
      return fail(error)
    }
  }

  /**
   * Deletes a game, stopping it first if it is being played. It is marked as deleted before
   * it is stopped, so the save a game makes as it ends cannot bring it back.
   */
  remove(id: string): void {
    this.deleted.add(id)
    this.runners.get(id)?.abort()
    this.runners.get(id)?.hangUp()
    this.runners.delete(id)
    this.series.delete(id)
    this.deps.store.deleteGame(id)
    this.deps.onRemoved?.(id)
  }

  /** Stops every game, for when the app closes. */
  abortAll(): void {
    for (const runner of this.runners.values()) {
      runner.abort()
      runner.hangUp()
    }
  }
}
