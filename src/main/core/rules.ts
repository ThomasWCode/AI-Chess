// The rules of chess, asked as questions about a position. Every function takes a FEN and
// keeps nothing, so the game runner owns the only state.

import { Chess, validateFen, type Square } from 'chess.js'
import type { Color, GameResult, Termination } from '@shared/types'
import { kingsPresent, parseFen, squareName } from './board'

export interface LegalMove {
  san: string
  uci: string
  fenAfter: string
}

function open(fen: string): Chess {
  // Validation is skipped because a game may be continuing from a position an illegal move made.
  return new Chess(fen, { skipValidation: true })
}

function toUci(move: { from: string; to: string; promotion?: string }): string {
  return move.from + move.to + (move.promotion ?? '')
}

const UCI = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/
const CASTLE_WITH_ZEROS = /^0(-0){1,2}[+#]?$/

/**
 * Plays `text` if the rules allow it: standard notation (`Nf3`), long notation (`Ng1-f3`) or
 * squares (`g1f3`). Returns null when they do not.
 */
export function tryMove(fen: string, text: string): LegalMove | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  // Castling written with zeros, `0-0`, is common; a zero anywhere else is left alone.
  const cleaned = CASTLE_WITH_ZEROS.test(trimmed) ? trimmed.replace(/0/g, 'O') : trimmed
  const chess = open(fen)
  const squares = UCI.exec(cleaned.toLowerCase())
  const candidates: (string | { from: string; to: string; promotion?: string })[] = [cleaned]
  if (squares) candidates.unshift({ from: squares[1], to: squares[2], promotion: squares[3] })
  for (const candidate of candidates) {
    try {
      const move = chess.move(candidate, { strict: false })
      return { san: move.san, uci: toUci(move), fenAfter: chess.fen() }
    } catch {
      // Not legal as written this way; try the next reading.
    }
  }
  return null
}

export function legalMoves(fen: string): { san: string; uci: string }[] {
  if (!bothKings(fen)) return []
  return open(fen)
    .moves({ verbose: true })
    .map((m) => ({ san: m.san, uci: toUci(m) }))
}

/** For each square with a piece that can move, the squares it can go to. */
export function legalDestinations(fen: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  if (!bothKings(fen)) return out
  for (const m of open(fen).moves({ verbose: true })) {
    const targets = (out[m.from] ??= [])
    if (!targets.includes(m.to)) targets.push(m.to)
  }
  return out
}

function bothKings(fen: string): boolean {
  const kings = kingsPresent(fen)
  return kings.w && kings.b
}

export type PositionStatus =
  { over: false } | { over: true; result: GameResult; termination: Termination }

/** Whether the position itself ends the game. Repetition needs the game's history, so the runner counts that. */
export function positionStatus(fen: string): PositionStatus {
  const kings = kingsPresent(fen)
  if (!kings.w || !kings.b) {
    // Only reachable after an illegal move was let stand: a king was left in check and taken.
    return { over: true, result: kings.w ? '1-0' : '0-1', termination: 'king-captured' }
  }
  const chess = open(fen)
  if (chess.isCheckmate()) {
    return { over: true, result: chess.turn() === 'w' ? '0-1' : '1-0', termination: 'checkmate' }
  }
  if (chess.isStalemate()) return { over: true, result: '1/2-1/2', termination: 'stalemate' }
  if (chess.isInsufficientMaterial()) {
    return { over: true, result: '1/2-1/2', termination: 'insufficient-material' }
  }
  if (chess.isDrawByFiftyMoves()) {
    return { over: true, result: '1/2-1/2', termination: 'fifty-move-rule' }
  }
  return { over: false }
}

export function turnOf(fen: string): Color {
  return parseFen(fen).turn
}

export function inCheck(fen: string): boolean {
  return bothKings(fen) && open(fen).inCheck()
}

/** The part of a FEN that says two positions are the same for repetition: pieces, turn, castling, en passant. */
export function repetitionKey(fen: string): string {
  let written = fen
  try {
    // The rules library names an en-passant square only when the capture can really be made,
    // and that is what makes two positions the same. A FEN typed in by hand may name one that
    // cannot be used.
    if (bothKings(fen)) written = open(fen).fen()
  } catch {
    // A position no game can reach: compare it as written.
  }
  return written.split(' ').slice(0, 4).join(' ')
}

/**
 * Whether a chess engine can be given this position. After an illegal move was let stand the
 * position may be one no game can reach, and engines crash or talk nonsense on those.
 */
export function isEngineSafe(fen: string): boolean {
  if (!validateFen(fen).ok) return false
  const state = parseFen(fen)
  const count = (piece: string): number => state.squares.filter((p) => p === piece).length
  if (count('K') !== 1 || count('k') !== 1) return false
  // The side that has just moved must not have left its own king to be taken.
  const waiting = state.turn === 'w' ? 'k' : 'K'
  const kingSquare = squareName(state.squares.indexOf(waiting)) as Square
  return !open(fen).isAttacked(kingSquare, state.turn)
}

export function isValidStartFen(fen: string): { ok: boolean; error?: string } {
  const checked = validateFen(fen)
  if (!checked.ok) return checked
  if (!isEngineSafe(fen)) return { ok: false, error: 'The side not to move is in check.' }
  return { ok: true }
}

/** Plays a list of SAN moves from a position; throws on the first one the rules refuse. */
export function playLine(startFen: string, sanMoves: string[]): LegalMove[] {
  const played: LegalMove[] = []
  let fen = startFen
  for (const san of sanMoves) {
    const move = tryMove(fen, san)
    if (!move) throw new Error(`"${san}" is not legal after ${played.length} moves of the line`)
    played.push(move)
    fen = move.fenAfter
  }
  return played
}
