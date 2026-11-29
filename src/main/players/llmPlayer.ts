// A model in a seat. The route (CLI or API) is behind LlmBackend; this class decides what the
// model is told and when, which is the same whatever the route.

import type { Color, InfoLevel, SeatSpec } from '@shared/types'
import { findMove } from '../core/reading'
import {
  recallQuestion,
  retryMessage,
  sideChatPreamble,
  systemPrompt,
  turnMessage,
  moveListText
} from '../core/prompts'
import type {
  ChatAnswer,
  ChatMode,
  LlmBackend,
  LlmSession,
  OnThinking,
  Player,
  PlayerAnswer,
  TranscriptEntry,
  TurnRequest
} from './types'

export class LlmPlayer implements Player {
  private readonly level: InfoLevel
  private readonly system: string
  /** The game's own conversation, in blind mode. The other modes ask a fresh question each move. */
  private session: LlmSession | null = null
  /** How many of the game's moves the game session has been told about. */
  private told = 0
  private side: LlmSession | null = null
  /** The moves the side conversation has been told, in order. */
  private sideKnows: string[] = []
  private line: Promise<unknown> = Promise.resolve()
  private readonly adminNotes: string[] = []
  private readonly log: TranscriptEntry[] = []

  constructor(
    readonly seat: SeatSpec,
    private readonly color: Color,
    private readonly backend: LlmBackend,
    options: { commentary: boolean },
    private readonly now: () => number = Date.now
  ) {
    this.level = seat.infoLevel ?? 'board'
    this.system = systemPrompt({
      color,
      infoLevel: this.level,
      commentary: options.commentary
    })
    this.record('app', 'system', this.system, 0)
  }

  /**
   * One thing at a time in the game's own conversation. A chat and a move asked for together
   * would each continue from the same point and one would be lost.
   */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.line.then(work, work)
    this.line = next.catch(() => undefined)
    return next
  }

  private record(
    from: TranscriptEntry['from'],
    kind: TranscriptEntry['kind'],
    text: string,
    ply: number
  ): void {
    this.log.push({ at: this.now(), from, kind, text, ply })
  }

  transcript(): TranscriptEntry[] {
    return [...this.log]
  }

  private facts(turn: TurnRequest, alreadyTold: number): Parameters<typeof turnMessage>[1] {
    return {
      color: this.color,
      fen: turn.fen,
      customStartFen: turn.customStartFen,
      moves: turn.moves,
      alreadyTold,
      legalSan: turn.legal.map((m) => m.san),
      adminNotes: this.adminNotes
    }
  }

  async requestMove(
    turn: TurnRequest,
    signal: AbortSignal,
    onThinking?: OnThinking
  ): Promise<PlayerAnswer> {
    let session: LlmSession
    let message: string
    if (this.level === 'blind') {
      session = this.session ??= this.backend.openSession({ system: this.system, persist: true })
      message = turn.retry
        ? retryMessage(this.level, turn.retry)
        : turnMessage(this.level, this.facts(turn, this.told))
    } else {
      // Nothing is remembered between moves, so a retry has to restate the whole turn.
      session = this.backend.openSession({ system: this.system, persist: false })
      message = turnMessage(this.level, this.facts(turn, 0))
      if (turn.retry) message += '\n\n' + retryMessage(this.level, turn.retry)
    }

    this.record('app', turn.retry ? 'retry' : 'turn', message, turn.moves.length)
    const reply =
      this.level === 'blind'
        ? await this.inTurn(() => session.send(message, signal, onThinking))
        : await session.send(message, signal, onThinking)
    this.record('model', 'reply', reply.text, turn.moves.length)
    // Counted only once the message has gone, so a cancelled request is told again in full.
    if (this.level === 'blind') this.told = turn.moves.length

    const found = findMove(reply.text)
    return {
      moveText: found.moveText,
      rawReply: reply.text,
      comment: found.comment,
      reasoningSummary: reply.reasoningSummary,
      usage: reply.usage,
      costUsd: reply.costUsd,
      durationMs: reply.durationMs,
      toolUse: reply.toolUse
    }
  }

  async chat(
    message: string,
    mode: ChatMode,
    turn: TurnRequest,
    signal?: AbortSignal
  ): Promise<ChatAnswer> {
    if (mode === 'game') {
      this.record('admin', 'game-chat', message, turn.moves.length)
      if (this.level !== 'blind' || !this.session) {
        // No conversation to speak into yet: the note rides along with every later move.
        this.adminNotes.push(message)
        return { text: '', queued: true }
      }
      const session = this.session
      const reply = await this.inTurn(() =>
        session.send(
          `Message from the game's organiser. This is not a request for a move: answer briefly and do not give a move.\n\n${message}`,
          signal
        )
      )
      this.record('model', 'game-chat', reply.text, turn.moves.length)
      return reply
    }

    const now = turn.moves.map((move) => move.uci)
    let session = this.side
    let knows = this.sideKnows
    const parts: string[] = []
    if (!session) {
      if (this.level === 'blind' && this.session) {
        // The copy knows what the game session knows, which is the game up to this player's
        // last turn: a move played since then has not been told to it yet.
        session = this.session.fork()
        knows = now.slice(0, this.told)
        parts.push(
          "This is a side conversation with the game's organiser. It is not part of the game: do not give a move unless asked."
        )
      } else {
        session = this.backend.openSession({ system: this.system, persist: true })
        knows = now
        parts.push(sideChatPreamble(this.color, this.facts(turn, 0)))
      }
    }
    if (!knows.every((uci, index) => now[index] === uci)) {
      // Moves it was told about have been taken back: give it the game as it now stands.
      const list = moveListText(turn.moves)
      parts.push(
        [
          'Moves have been taken back since you were last told the position. The game now stands like this.',
          list ? `Moves so far: ${list}` : 'No moves have been played yet.',
          `Position (FEN): ${turn.fen}`
        ].join('\n\n')
      )
    } else if (now.length > knows.length) {
      const since = moveListText(turn.moves.slice(knows.length))
      parts.push(`These moves have been played since you were last told the position: ${since}`)
    }
    parts.push(message)
    this.record('admin', 'side-chat', message, turn.moves.length)
    const reply = await session.send(parts.join('\n\n'), signal)
    // Kept only now that the message has gone, so a request that failed is told it all again.
    this.side = session
    this.sideKnows = now
    this.record('model', 'side-chat', reply.text, turn.moves.length)
    return reply
  }

  async recall(turn: TurnRequest, signal?: AbortSignal): Promise<ChatAnswer> {
    if (this.level !== 'blind' || !this.session) {
      throw new Error('It has no memory of the game to be asked about.')
    }
    // A copy of its own each time: an earlier conversation may have told it where the pieces are.
    const copy = this.session.fork()
    const message = recallQuestion(moveListText(turn.moves.slice(this.told)))
    this.record('admin', 'side-chat', message, turn.moves.length)
    const reply = await copy.send(message, signal)
    this.record('model', 'side-chat', reply.text, turn.moves.length)
    return reply
  }

  async dispose(): Promise<void> {
    // The conversations are kept, so the model can still be asked about the game once it is over.
  }
}
