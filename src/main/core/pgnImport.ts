// Reads a PGN file into games the library can hold and replay.

import { randomUUID } from 'node:crypto'
import { Chess } from 'chess.js'
import {
  DEFAULT_MAX_PLIES,
  START_FEN,
  competitorKey,
  competitorLabel,
  type GameConfig,
  type GameResult,
  type GameSnapshot,
  type MoveRecord,
  type SeatSpec
} from '@shared/types'
import { positionStatus } from './rules'

/** Splits a file of several games into one text per game: each starts at an `[Event` tag. */
export function splitPgn(text: string): string[] {
  const games = text
    .replace(/\r\n/g, '\n')
    .split(/\n(?=\[Event\s)/)
    .map((game) => game.trim())
    .filter(Boolean)
  return games.length ? games : []
}

function pgnDate(header: string | null | undefined, fallback: number): number {
  const match = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(header ?? '')
  if (!match) return fallback
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isFinite(at) ? at : fallback
}

/** One game of PGN as a finished game in the library. Throws when the moves cannot be read. */
export function gameFromPgn(pgn: string, now = Date.now()): GameSnapshot {
  const chess = new Chess()
  chess.loadPgn(pgn)
  const headers = chess.header()
  const seat = (name: string | null | undefined, fallback: string): SeatSpec => ({
    route: 'human',
    name: (name ?? '').trim() || fallback
  })
  const white = seat(headers['White'], 'White')
  const black = seat(headers['Black'], 'Black')
  const history = chess.history({ verbose: true })
  const startFen = history.length ? history[0].before : (headers['FEN'] ?? START_FEN)

  const moves: MoveRecord[] = history.map((move, index) => ({
    ply: index + 1,
    color: move.color,
    san: move.san,
    uci: move.from + move.to + (move.promotion ?? ''),
    fenBefore: move.before,
    fenAfter: move.after,
    legal: true,
    source: 'player',
    attempts: []
  }))
  const fen = moves.length ? moves[moves.length - 1].fenAfter : startFen

  const said = headers['Result']
  const position = positionStatus(fen)
  const result: GameResult | undefined =
    said === '1-0' || said === '0-1' || said === '1/2-1/2'
      ? said
      : position.over
        ? position.result
        : undefined
  const at = pgnDate(headers['Date'], now)

  const config: GameConfig = {
    white,
    black,
    startFen: startFen === START_FEN ? undefined : startFen,
    openingName: headers['Event'] && headers['Event'] !== '?' ? headers['Event'] : undefined,
    illegalPolicy: { mode: 'ask' },
    commentary: false,
    maxPlies: Math.max(DEFAULT_MAX_PLIES, moves.length),
    stepMode: false
  }
  const seatState = (spec: SeatSpec): GameSnapshot['white'] => ({
    spec,
    key: competitorKey(spec),
    label: competitorLabel(spec),
    costUsd: 0,
    thinkingMs: 0,
    illegalAttempts: 0
  })
  return {
    id: randomUUID(),
    config,
    status: result ? 'finished' : 'interrupted',
    statusNote: 'Brought in from a PGN file.',
    stepMode: false,
    fen,
    startFen,
    turn: fen.split(' ')[1] === 'b' ? 'b' : 'w',
    moves,
    result,
    // PGN says who won, not how: the board tells us when it ended in mate or a draw.
    termination: position.over ? position.termination : 'unknown',
    flags: { imported: true },
    white: seatState(white),
    black: seatState(black),
    chat: [],
    createdAt: at,
    startedAt: at,
    finishedAt: at
  }
}
