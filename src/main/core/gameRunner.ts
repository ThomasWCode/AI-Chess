// One game, from first move to result. The runner owns the position and asks the two
// players for moves in turn; everything the admin can do to a game is a method here.
// It knows nothing about windows, files or which kind of player it is driving.

import { randomUUID } from 'node:crypto'
import {
  START_FEN,
  addUsage,
  competitorKey,
  competitorLabel,
  isLlmRoute,
  type Attempt,
  type ChatEntry,
  type Color,
  type GameConfig,
  type GameFlags,
  type GameResult,
  type GameSnapshot,
  type GameStatus,
  type IllegalDecision,
  type IllegalPolicy,
  type MoveRecord,
  type PendingIllegal,
  type Recall,
  type SeatState,
  type SquareMove,
  type Termination,
  type ThinkingText
} from '@shared/types'
import { comparePlacements, readPlacement, whyNoRecall, whyNoTakeBack } from '@shared/display'
import { forceMove, longNotation } from './board'
import { legalMoves, playLine, positionStatus, repetitionKey, tryMove, turnOf } from './rules'
import { readAsSquares } from './reading'
import type { RetryFacts } from './prompts'
import {
  RateLimitError,
  isAbort,
  type ChatAnswer,
  type ChatMode,
  type Player,
  type PlayerAnswer,
  type TranscriptEntry,
  type TurnRequest
} from '../players/types'
import { HumanPlayer } from '../players/simple'

export type { IllegalDecision }

export interface RunnerOptions {
  id?: string
  now?: () => number
  /** Waits out a usage limit. Rejects if the signal fires first. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

const FIVE_MINUTES = 5 * 60_000
const ONE_HOUR = 60 * 60_000

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = (): void => {
      clearTimeout(timer)
      const error = new Error('The wait was aborted')
      error.name = 'AbortError'
      reject(error)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

/** Dollars to the cent, or with enough places to show a fraction of one. */
function dollars(usd: number): string {
  return `$${usd.toFixed(usd > 0 && usd < 0.01 ? 4 : 2)}`
}

/** Why the request to a player was cut short. */
type Interruption = 'force' | 'cancel' | 'stop' | 'take-back'

export class GameRunner {
  readonly id: string
  private readonly now: () => number
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>

  private readonly startFen: string
  private fen: string
  private readonly moves: MoveRecord[] = []
  private readonly seen = new Map<string, number>()

  private status: GameStatus = 'ready'
  private statusNote: string | undefined
  private result: GameResult | undefined
  private termination: Termination | undefined
  private readonly flags: GameFlags = {}
  private readonly seats: Record<Color, SeatState>
  private thinking: { color: Color; since: number } | undefined
  private pendingIllegal: PendingIllegal | undefined
  private unplayedAttempts: { color: Color; attempts: Attempt[] } | undefined
  private readonly chatLog: ChatEntry[] = []
  private readonly recalls: Recall[] = []
  private readonly recalling = new Set<Color>()
  /** Cuts short whatever is being said to a model. */
  private readonly talk = new AbortController()
  private resumesAt: number | undefined
  private readonly createdAt: number
  private startedAt: number | undefined
  private finishedAt: number | undefined

  private paused = false
  private stepMode: boolean
  private illegalPolicy: IllegalPolicy
  private holding = false
  private budgetUsd: number | undefined
  private capped = false
  private steps = 0
  private wake: (() => void) | null = null
  private current: AbortController | null = null
  private interruption: Interruption | null = null
  private forced: SquareMove | null = null
  private decide: ((decision: IllegalDecision) => void) | null = null
  private started = false

  private readonly changeListeners = new Set<(snapshot: GameSnapshot) => void>()
  private readonly thinkingListeners = new Set<(piece: Omit<ThinkingText, 'at'>) => void>()
  private readonly moveListeners = new Set<(move: MoveRecord, snapshot: GameSnapshot) => void>()

  constructor(
    readonly config: GameConfig,
    private readonly players: Record<Color, Player>,
    options: RunnerOptions = {}
  ) {
    this.id = options.id ?? randomUUID()
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? defaultSleep
    this.createdAt = this.now()
    this.startFen = config.startFen ?? START_FEN
    this.fen = this.startFen
    this.stepMode = config.stepMode
    this.illegalPolicy = config.illegalPolicy
    this.budgetUsd = config.budgetUsd
    this.seats = {
      w: this.newSeat(config.white),
      b: this.newSeat(config.black)
    }
    this.count(this.fen)
    for (const move of playLine(this.startFen, config.openingMoves ?? [])) {
      this.moves.push({
        ply: this.moves.length + 1,
        color: turnOf(this.fen),
        san: move.san,
        uci: move.uci,
        fenBefore: this.fen,
        fenAfter: move.fenAfter,
        legal: true,
        source: 'opening',
        attempts: []
      })
      this.fen = move.fenAfter
      this.count(this.fen)
    }
  }

  private newSeat(spec: GameConfig['white']): SeatState {
    return {
      spec,
      key: competitorKey(spec),
      label: competitorLabel(spec),
      costUsd: 0,
      thinkingMs: 0,
      illegalAttempts: 0
    }
  }

  // ---- what the outside can watch -------------------------------------------------------

  onChange(listener: (snapshot: GameSnapshot) => void): () => void {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  /** Told each piece of what a model says it is thinking, as it comes. */
  onThinking(listener: (piece: Omit<ThinkingText, 'at'>) => void): () => void {
    this.thinkingListeners.add(listener)
    return () => this.thinkingListeners.delete(listener)
  }

  onMove(listener: (move: MoveRecord, snapshot: GameSnapshot) => void): () => void {
    this.moveListeners.add(listener)
    return () => this.moveListeners.delete(listener)
  }

  snapshot(): GameSnapshot {
    return {
      id: this.id,
      config: this.config,
      status: this.status,
      statusNote: this.statusNote,
      stepMode: this.stepMode,
      illegalPolicy: this.illegalPolicy,
      holding: this.holding || undefined,
      budgetUsd: this.budgetUsd,
      capped: this.capped || undefined,
      pausing: (this.paused && this.status !== 'paused' && !this.over) || undefined,
      fen: this.fen,
      startFen: this.startFen,
      turn: this.turn,
      moves: this.moves.map((m) => ({ ...m })),
      result: this.result,
      termination: this.termination,
      flags: { ...this.flags },
      white: { ...this.seats.w },
      black: { ...this.seats.b },
      thinking: this.thinking,
      pendingIllegal: this.pendingIllegal,
      unplayedAttempts: this.unplayedAttempts,
      chat: [...this.chatLog],
      ...(this.recalls.length ? { recalls: [...this.recalls] } : {}),
      resumesAt: this.resumesAt,
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt
    }
  }

  /** Everything said to and by each model player. */
  transcripts(): Record<Color, TranscriptEntry[]> {
    return {
      w: this.players.w.transcript?.() ?? [],
      b: this.players.b.transcript?.() ?? []
    }
  }

  /** Attaches the engine's view of a move once the analysis has it. */
  setEval(ply: number, evaluation: MoveRecord['eval']): void {
    const move = this.moves[ply - 1]
    if (!move) return
    move.eval = evaluation
    this.changed()
  }

  private get turn(): Color {
    return turnOf(this.fen)
  }

  private get over(): boolean {
    return this.status === 'finished' || this.status === 'interrupted'
  }

  private changed(): void {
    if (!this.changeListeners.size) return
    const snapshot = this.snapshot()
    for (const listener of this.changeListeners) listener(snapshot)
  }

  private set(status: GameStatus, note?: string): void {
    this.status = status
    this.statusNote = note
    this.changed()
  }

  private count(fen: string): number {
    const key = repetitionKey(fen)
    const times = (this.seen.get(key) ?? 0) + 1
    this.seen.set(key, times)
    return times
  }

  // ---- the game itself ------------------------------------------------------------------

  /** Plays the game to its end and returns the final state. */
  async run(): Promise<GameSnapshot> {
    if (this.started) throw new Error('This game has already been started')
    this.started = true
    this.startedAt = this.now()
    // The opening may already have repeated a position three times.
    this.checkPosition(this.seen.get(repetitionKey(this.fen)) ?? 1)
    while (!this.over) {
      await this.gate()
      if (this.over) break
      try {
        await this.takeTurn()
      } catch (error) {
        if (this.over) break
        const message = error instanceof Error ? error.message : String(error)
        this.finish(undefined, 'error', `Stopped by an error: ${message}`)
      }
      // Two players that answer at once (the random mover, say) would otherwise play the whole
      // game without anything else in the process getting a turn, a pause or an abort included.
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    await Promise.allSettled([this.players.w.dispose(), this.players.b.dispose()])
    return this.snapshot()
  }

  /** Holds the game while it is paused, or in step mode until the admin allows a move. */
  private async gate(): Promise<void> {
    await this.underCap()
    while (!this.over && this.steps === 0 && (this.paused || this.stepMode)) {
      // The way to wake the game exists before anyone is told it is paused.
      const woken = new Promise<void>((resolve) => (this.wake = resolve))
      this.set(
        'paused',
        this.stepMode && !this.paused ? 'Step mode: waiting for the next step.' : undefined
      )
      await woken
    }
    if (this.steps > 0) this.steps--
    if (!this.over) this.set('running')
  }

  private get spent(): number {
    return this.seats.w.costUsd + this.seats.b.costUsd
  }

  private get atCap(): boolean {
    return this.budgetUsd !== undefined && this.spent >= this.budgetUsd
  }

  /** Holds the game while it has spent its cap, until the cap is raised or the game ends. */
  private async underCap(): Promise<void> {
    while (!this.over && this.atCap) {
      const woken = new Promise<void>((resolve) => (this.wake = resolve))
      this.capped = true
      this.set(
        'paused',
        `The spending cap of ${dollars(this.budgetUsd!)} was reached (${dollars(this.spent)} spent). Raise it to carry on.`
      )
      await woken
    }
    if (!this.capped) return
    this.capped = false
    if (!this.over) this.set('running')
  }

  private turnRequest(retry?: RetryFacts): TurnRequest {
    return {
      color: this.turn,
      fen: this.fen,
      customStartFen:
        this.config.startFen && this.config.startFen !== START_FEN ? this.startFen : undefined,
      moves: this.moves.map((m) => ({ ...m })),
      legal: legalMoves(this.fen),
      retry
    }
  }

  /**
   * Asks a player for a move, waiting out any usage limit. Returns null when the request was
   * cut short by the admin; `this.interruption` says why. Returns 'again' when the spending cap
   * was reached while a limit was waited out: it has to be met before another request.
   */
  private async ask(
    player: Player,
    color: Color,
    retry?: RetryFacts
  ): Promise<PlayerAnswer | null | 'again'> {
    const controller = new AbortController()
    this.current = controller
    this.interruption = null
    this.thinking = { color, since: this.now() }
    this.changed()
    try {
      for (let waits = 0; ; waits++) {
        try {
          const asked = this.now()
          const since = this.thinking?.since ?? asked
          const answer = await player.requestMove(
            this.turnRequest(retry),
            controller.signal,
            (text) => {
              // A route may have something left to say after it was cut short.
              if (controller.signal.aborted || !text) return
              const piece = { id: this.id, color, ply: this.moves.length + 1, since, text }
              for (const listener of this.thinkingListeners) listener(piece)
            }
          )
          // A player that takes no notice of the signal can still answer after being cut short.
          if (controller.signal.aborted) return null
          // Counted as it comes: what it cost was spent, whatever becomes of the move.
          this.account(color, answer)
          return await this.paced(player, answer, asked, controller.signal)
        } catch (error) {
          if (controller.signal.aborted || isAbort(error)) return null
          if (!(error instanceof RateLimitError)) throw error
          const wait = error.retryAfterMs ?? Math.min(ONE_HOUR, FIVE_MINUTES * 2 ** waits)
          this.resumesAt = this.now() + wait
          this.set('waiting-for-limit', `${this.seats[color].label}: ${error.message}`)
          try {
            await this.sleep(wait, controller.signal)
          } catch {
            return null
          }
          this.resumesAt = undefined
          if (this.atCap) return 'again'
          this.thinking = { color, since: this.now() }
          this.set('running')
        }
      }
    } finally {
      this.current = null
      this.thinking = undefined
      this.resumesAt = undefined
    }
  }

  /**
   * Holds a move that came back sooner than the game's pace. What cuts a request short cuts this
   * short too: "stop waiting" plays the move and pauses after it, since the player has already
   * given it; anything else drops it.
   */
  private async paced(
    player: Player,
    answer: PlayerAnswer,
    asked: number,
    signal: AbortSignal
  ): Promise<PlayerAnswer | null> {
    const left = (this.config.minMoveMs ?? 0) - (this.now() - asked)
    if (left <= 0 || player instanceof HumanPlayer) return answer
    // Only a move is held: an illegal answer is not one, and is dealt with at once.
    if (!answer.moveText || !tryMove(this.fen, answer.moveText)) return answer
    // Nobody is thinking any more: the clock stops while the move is held.
    this.thinking = undefined
    this.holding = true
    this.changed()
    try {
      await this.sleep(left, signal)
    } catch {
      // Cut short: what is done about it is below.
    } finally {
      this.holding = false
    }
    if (!signal.aborted) return answer
    if (this.interruption === 'cancel') {
      this.interruption = null
      this.paused = true
      return answer
    }
    return null
  }

  private account(
    color: Color,
    answer: { usage?: PlayerAnswer['usage']; costUsd?: number; durationMs?: number }
  ): void {
    const seat = this.seats[color]
    seat.usage = addUsage(seat.usage, answer.usage)
    seat.thinkingMs += answer.durationMs ?? 0
    if (answer.costUsd === undefined) {
      // Only the paid routes can have a cost that is not known.
      if (answer.usage && seat.spec.route.endsWith('-api')) seat.costUnknown = true
    } else {
      seat.costUsd += answer.costUsd
    }
  }

  private async takeTurn(): Promise<void> {
    const color = this.turn
    const player = this.players[color]
    const attempts: Attempt[] = []
    let retry: RetryFacts | undefined

    const { fen } = this
    for (;;) {
      // Every request is paid for, an answer asked for again included.
      await this.underCap()
      // While it waited the admin may have ended the game, moved for a side or taken one back.
      if (this.over || this.fen !== fen) return
      const answer = await this.ask(player, color, retry)
      if (answer === 'again') continue

      if (!answer) {
        const why = this.interruption
        this.interruption = null
        if (why === 'force' && this.forced) {
          const move = this.forced
          this.forced = null
          this.playSquares(color, move, 'admin', undefined, attempts)
          return
        }
        if (why === 'stop') return
        if (why === 'take-back') return
        // Cancelled: hold the game. The same turn is asked again when it resumes.
        this.paused = true
        return
      }

      if (answer.toolUse?.length) {
        this.flags.toolUse = true
        this.statusNote = `${this.seats[color].label} used a tool (${answer.toolUse.join(', ')}). The game no longer counts for ratings.`
      }

      const legal = answer.moveText ? tryMove(this.fen, answer.moveText) : null
      if (legal) {
        this.apply({
          color,
          san: legal.san,
          uci: legal.uci,
          fenAfter: legal.fenAfter,
          legal: true,
          source: 'player',
          answer,
          attempts
        })
        return
      }

      if (player instanceof HumanPlayer) continue // The board only offers legal moves; ask again.
      if (!isLlmRoute(player.seat.route)) {
        throw new Error(
          `${this.seats[color].label} gave "${answer.moveText}", which is not a legal move`
        )
      }

      this.seats[color].illegalAttempts++
      const attempt: Attempt = {
        moveText: answer.moveText,
        reason: answer.moveText ? 'not-legal' : 'no-move-found',
        rawReply: answer.rawReply,
        reasoningSummary: answer.reasoningSummary,
        durationMs: answer.durationMs,
        usage: answer.usage,
        costUsd: answer.costUsd,
        outcome: 'retried'
      }
      const attemptNumber = attempts.length + 1

      let decision: IllegalDecision
      if (this.illegalPolicy.mode === 'auto') {
        decision = this.byRule(this.illegalPolicy.retries, attemptNumber)
      } else {
        this.pendingIllegal = {
          color,
          moveText: attempt.moveText,
          reason: attempt.reason,
          rawReply: attempt.rawReply,
          reasoningSummary: attempt.reasoningSummary,
          reading: attempt.moveText
            ? (readAsSquares(this.fen, attempt.moveText) ?? undefined)
            : undefined,
          attemptNumber
        }
        // The way to answer exists before anyone is told there is a question.
        const decided = new Promise<IllegalDecision>((resolve) => (this.decide = resolve))
        this.set('awaiting-illegal-decision')
        decision = await decided
        const reading = this.pendingIllegal?.reading
        this.decide = null
        this.pendingIllegal = undefined
        if (this.over) return
        if (this.interruption === 'take-back') {
          // The position this answer was for is gone.
          this.interruption = null
          return
        }
        if (decision.action === 'play') {
          const move = decision.move ?? reading
          if (move) {
            attempts.push({ ...attempt, outcome: 'played-anyway' })
            this.status = 'running'
            if (decision.move) this.playSquares(color, move, 'admin', undefined, attempts)
            else this.playSquares(color, move, 'player', answer, attempts)
            return
          }
          // Nothing to play: the app could not read the move and no squares were given.
          decision = { action: 'retry' }
        }
        this.status = 'running'
      }

      if (decision.action === 'forfeit') {
        attempts.push({ ...attempt, outcome: 'forfeited' })
        this.unplayedAttempts = { color, attempts }
        this.finish(color === 'w' ? '0-1' : '1-0', 'illegal-move-forfeit')
        return
      }
      attempts.push(attempt)
      retry = { moveText: attempt.moveText }
      this.changed()
    }
  }

  /**
   * Plays a move given as squares, whether or not the rules allow it: a move the admin made,
   * or a player's illegal move the admin let stand.
   */
  private playSquares(
    color: Color,
    move: SquareMove,
    source: 'admin' | 'player',
    answer: PlayerAnswer | undefined,
    attempts: Attempt[]
  ): void {
    if (source === 'admin') this.flags.adminAltered = true
    const legal = tryMove(this.fen, move.from + move.to + (move.promotion ?? ''))
    if (legal) {
      this.apply({
        color,
        san: legal.san,
        uci: legal.uci,
        fenAfter: legal.fenAfter,
        legal: true,
        source,
        answer,
        attempts
      })
      return
    }
    const fenAfter = forceMove(this.fen, move)
    if (!fenAfter) throw new Error(`There is no piece on ${move.from} to move`)
    this.flags.illegalPlayed = true
    this.apply({
      color,
      san: longNotation(this.fen, move),
      uci: move.from + move.to + (move.promotion ?? ''),
      fenAfter,
      legal: false,
      source,
      answer,
      attempts
    })
  }

  private apply(input: {
    color: Color
    san: string
    uci: string
    fenAfter: string
    legal: boolean
    source: MoveRecord['source']
    answer?: PlayerAnswer
    attempts: Attempt[]
  }): void {
    const record: MoveRecord = {
      ply: this.moves.length + 1,
      color: input.color,
      san: input.san,
      uci: input.uci,
      fenBefore: this.fen,
      fenAfter: input.fenAfter,
      legal: input.legal,
      source: input.source,
      rawReply: input.answer?.rawReply,
      comment: input.answer?.comment,
      reasoningSummary: input.answer?.reasoningSummary,
      durationMs: input.answer?.durationMs,
      usage: input.answer?.usage,
      costUsd: input.answer?.costUsd,
      attempts: input.attempts
    }
    this.moves.push(record)
    this.fen = input.fenAfter
    const times = this.count(this.fen)
    this.checkPosition(times)
    const snapshot = this.snapshot()
    for (const listener of this.moveListeners) listener({ ...record }, snapshot)
    this.changed()
  }

  private checkPosition(timesSeen = 1): void {
    if (this.over) return
    let status: ReturnType<typeof positionStatus>
    try {
      status = positionStatus(this.fen)
    } catch {
      // A position no game can reach, after an illegal move was let stand: play on.
      status = { over: false }
    }
    if (status.over) return this.finish(status.result, status.termination)
    if (timesSeen >= 3) return this.finish('1/2-1/2', 'threefold-repetition')
    if (this.moves.length >= this.config.maxPlies) return this.finish('1/2-1/2', 'move-cap')
  }

  private finish(result: GameResult | undefined, termination: Termination, note?: string): void {
    if (this.over) return
    this.result = result
    this.termination = termination
    this.finishedAt = this.now()
    this.capped = false
    this.pendingIllegal = undefined
    this.thinking = undefined
    this.set(result ? 'finished' : 'interrupted', note)
    this.wake?.()
    this.decide?.({ action: 'retry' })
    this.current?.abort()
  }

  // ---- what the admin can do ------------------------------------------------------------

  /** Takes effect before the next move; a move already being thought about is still played. */
  pause(): void {
    if (this.over) return
    this.paused = true
    this.changed()
  }

  resume(): void {
    this.paused = false
    this.wake?.()
    this.wake = null
    this.changed()
  }

  setStepMode(on: boolean): void {
    this.stepMode = on
    if (!on) {
      this.wake?.()
      this.wake = null
    }
    this.changed()
  }

  /** Allows one move, in step mode or while paused. */
  step(): void {
    if (this.over || this.current) return
    this.steps++
    this.wake?.()
    this.wake = null
  }

  /** Stops waiting for the move being thought about and pauses. The turn is asked again on resume. */
  cancelThinking(): void {
    if (!this.current) return
    this.interruption = 'cancel'
    this.current.abort()
  }

  /** Answers an illegal move that is waiting for a decision. */
  decideIllegal(decision: IllegalDecision): boolean {
    if (!this.decide) return false
    this.decide(decision)
    return true
  }

  private byRule(retries: number, attemptNumber: number): IllegalDecision {
    return attemptNumber > retries ? { action: 'forfeit' } : { action: 'retry' }
  }

  /** Changes what is done about illegal answers; one that is waiting is settled by the new rule. */
  setIllegalPolicy(policy: IllegalPolicy): void {
    if (this.over) return
    this.illegalPolicy = policy
    if (policy.mode === 'auto' && this.decide && this.pendingIllegal) {
      this.decide(this.byRule(policy.retries, this.pendingIllegal.attemptNumber))
    }
    this.changed()
  }

  /** Moves the spending cap; a game paused at it goes on if that is enough. */
  setBudget(usd: number): void {
    if (this.over) return
    this.budgetUsd = usd
    this.wake?.()
    this.wake = null
    this.changed()
  }

  /** Plays a move for the side to move, legal or not. */
  forceMove(move: SquareMove): void {
    if (this.over) return
    if (this.decide) {
      this.decide({ action: 'play', move })
      return
    }
    if (this.current) {
      this.forced = move
      this.interruption = 'force'
      this.current.abort()
      return
    }
    this.playSquares(this.turn, move, 'admin', undefined, [])
  }

  /** A person's move from the board. False when it is not a person's turn. */
  humanMove(move: SquareMove): boolean {
    const player = this.players[this.turn]
    return player instanceof HumanPlayer && player.submit(move)
  }

  /** Ends the game with a result the admin chose. */
  adjudicate(result: GameResult): void {
    if (this.over) return
    this.flags.adminAltered = true
    this.interruption = 'stop'
    this.finish(result, 'admin-decision')
  }

  /** Cuts short what is being said to its models: the game is deleted, or the app is closing. */
  hangUp(): void {
    this.talk.abort()
  }

  /** Stops the game with no result. */
  abort(): void {
    if (this.over) return
    this.interruption = 'stop'
    this.finish(undefined, 'aborted')
  }

  /**
   * Takes back the last move. Not possible while a seat plays blind: its conversation
   * already holds the move and cannot be rewound.
   */
  takeBack(): { ok: true } | { ok: false; why: string } {
    const last = this.moves[this.moves.length - 1]
    const why = whyNoTakeBack({
      status: this.status,
      moves: this.moves,
      white: this.seats.w,
      black: this.seats.b
    })
    if (why) return { ok: false, why }
    const key = repetitionKey(this.fen)
    this.seen.set(key, Math.max(0, (this.seen.get(key) ?? 1) - 1))
    this.moves.pop()
    this.fen = last.fenBefore
    this.flags.adminAltered = true
    if (this.decide) {
      this.interruption = 'take-back'
      this.pendingIllegal = undefined
      this.decide({ action: 'retry' })
    }
    if (this.current) {
      this.interruption = 'take-back'
      this.current.abort()
    }
    this.changed()
    return { ok: true }
  }

  /**
   * Asks a model playing blind where it thinks the pieces are. The game never sees it: it is asked
   * of a copy of the model's conversation.
   */
  async recall(color: Color): Promise<Recall> {
    const player = this.players[color]
    const why = whyNoRecall(
      {
        moves: this.moves,
        white: this.seats.w,
        black: this.seats.b,
        turn: this.turn,
        thinking: this.thinking,
        holding: this.holding,
        pendingIllegal: this.pendingIllegal
      },
      color
    )
    if (why || !player.recall) throw new Error(why ?? 'It cannot be asked.')
    if (this.recalling.has(color)) throw new Error('It has been asked already.')
    this.recalling.add(color)
    try {
      // The board as it stands when it is asked: the game may go on while it answers.
      const { fen } = this
      const ply = this.moves.length
      const answer = await player.recall({ ...this.turnRequest(), color }, this.talk.signal)
      this.account(color, { usage: answer.usage, costUsd: answer.costUsd })
      const placement = readPlacement(answer.text)
      const recall: Recall = {
        at: this.now(),
        color,
        ply,
        text: answer.text,
        ...(placement ? { placement, wrong: comparePlacements(fen, placement).length } : {})
      }
      this.recalls.push(recall)
      this.changed()
      return recall
    } finally {
      this.recalling.delete(color)
    }
  }

  /** Talks to a model player. */
  async chat(color: Color, message: string, mode: ChatMode): Promise<ChatAnswer> {
    const player = this.players[color]
    if (!player.chat) throw new Error(`${this.seats[color].label} cannot be talked to.`)
    if (mode === 'game') {
      if (this.over) {
        // Nothing said now could have changed how it played, so the game is left as it stands.
        throw new Error('The game is over, so nothing can be said into it. Say it aside instead.')
      }
      if (this.thinking?.color === color) {
        throw new Error(
          'Wait until it has moved, or pause the game, before speaking into its game.'
        )
      }
      this.flags.interfered = true
    }
    this.chatLog.push({ at: this.now(), color, mode, from: 'admin', text: message })
    this.changed()
    const request = { ...this.turnRequest(), color }
    const answer = await player.chat(message, mode, request, this.talk.signal)
    this.account(color, { usage: answer.usage, costUsd: answer.costUsd })
    this.chatLog.push({
      at: this.now(),
      color,
      mode,
      from: 'model',
      text: answer.queued ? 'It will see this note with its next move.' : answer.text
    })
    this.changed()
    return answer
  }
}
