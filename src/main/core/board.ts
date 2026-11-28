// A plain board that will do whatever it is told. The rules library refuses illegal moves,
// which is its job; this file exists for the moves an admin lets stand anyway.

import type { Color, SquareMove } from '@shared/types'

export interface BoardState {
  /** 64 squares in FEN order: a8 first, h1 last. A piece is a FEN letter, uppercase for White. */
  squares: (string | null)[]
  turn: Color
  /** Castling rights as in FEN, such as `KQkq`, or `-`. */
  castling: string
  enPassant: string
  halfMoves: number
  moveNumber: number
}

const FILES = 'abcdefgh'

export function squareIndex(square: string): number {
  const file = FILES.indexOf(square[0])
  const rank = Number(square[1])
  if (square.length !== 2 || file < 0 || !(rank >= 1 && rank <= 8)) return -1
  return (8 - rank) * 8 + file
}

export function squareName(index: number): string {
  return FILES[index % 8] + String(8 - Math.floor(index / 8))
}

export function pieceColor(piece: string): Color {
  return piece === piece.toUpperCase() ? 'w' : 'b'
}

export function parseFen(fen: string): BoardState {
  const [placement, turn, castling, enPassant, halfMoves, moveNumber] = fen.trim().split(/\s+/)
  const squares: (string | null)[] = []
  for (const row of placement.split('/')) {
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') {
        for (let i = 0; i < Number(ch); i++) squares.push(null)
      } else {
        squares.push(ch)
      }
    }
  }
  if (squares.length !== 64) throw new Error(`Not a board of 64 squares: ${fen}`)
  return {
    squares,
    turn: turn === 'b' ? 'b' : 'w',
    castling: castling && castling !== '' ? castling : '-',
    enPassant: enPassant ?? '-',
    halfMoves: Number(halfMoves ?? 0) || 0,
    moveNumber: Number(moveNumber ?? 1) || 1
  }
}

export function formatFen(state: BoardState): string {
  const rows: string[] = []
  for (let r = 0; r < 8; r++) {
    let row = ''
    let empty = 0
    for (let f = 0; f < 8; f++) {
      const piece = state.squares[r * 8 + f]
      if (piece) {
        if (empty) row += String(empty)
        empty = 0
        row += piece
      } else {
        empty++
      }
    }
    if (empty) row += String(empty)
    rows.push(row)
  }
  return [
    rows.join('/'),
    state.turn,
    state.castling || '-',
    state.enPassant || '-',
    String(state.halfMoves),
    String(state.moveNumber)
  ].join(' ')
}

/** Which kings are still on the board. */
export function kingsPresent(fen: string): { w: boolean; b: boolean } {
  const placement = fen.split(' ')[0]
  return { w: placement.includes('K'), b: placement.includes('k') }
}

function dropRights(castling: string, lost: string): string {
  const kept = [...castling].filter((c) => c !== '-' && !lost.includes(c)).join('')
  return kept || '-'
}

/** The castling rights that go when a piece leaves, or is captured on, a square. */
const RIGHTS_BY_SQUARE: Record<string, string> = {
  e1: 'KQ',
  h1: 'K',
  a1: 'Q',
  e8: 'kq',
  h8: 'k',
  a8: 'q'
}

/**
 * Moves the piece on `from` to `to` whether or not the rules allow it, and passes the turn.
 * Whatever stood on `to` is captured. A king moving two files along its home rank takes the
 * corner rook with it, so an illegal castle looks like a castle. A pawn reaching the last rank
 * promotes, to a queen unless told otherwise. Returns null when there is no piece on `from`.
 */
export function forceMove(fen: string, move: SquareMove): string | null {
  const state = parseFen(fen)
  const from = squareIndex(move.from)
  const to = squareIndex(move.to)
  if (from < 0 || to < 0 || from === to) return null
  const piece = state.squares[from]
  if (!piece) return null

  const color = pieceColor(piece)
  const kind = piece.toLowerCase()
  const captured = state.squares[to]

  state.squares[from] = null
  let placed = piece
  const lastRank = color === 'w' ? '8' : '1'
  if (kind === 'p' && move.to[1] === lastRank) {
    const promoted = move.promotion ?? 'q'
    placed = color === 'w' ? promoted.toUpperCase() : promoted
  }
  state.squares[to] = placed

  const homeRank = color === 'w' ? '1' : '8'
  if (
    kind === 'k' &&
    move.from === `e${homeRank}` &&
    (move.to === `g${homeRank}` || move.to === `c${homeRank}`)
  ) {
    const rookFrom = squareIndex((move.to[0] === 'g' ? 'h' : 'a') + homeRank)
    const rookTo = squareIndex((move.to[0] === 'g' ? 'f' : 'd') + homeRank)
    const rook = state.squares[rookFrom]
    if (rook && rook.toLowerCase() === 'r' && pieceColor(rook) === color) {
      state.squares[rookFrom] = null
      state.squares[rookTo] = rook
    }
  }

  state.castling = dropRights(
    state.castling,
    (RIGHTS_BY_SQUARE[move.from] ?? '') + (RIGHTS_BY_SQUARE[move.to] ?? '')
  )
  state.enPassant = '-'
  state.halfMoves = kind === 'p' || captured ? 0 : state.halfMoves + 1
  if (state.turn === 'b') state.moveNumber += 1
  state.turn = state.turn === 'w' ? 'b' : 'w'
  return formatFen(state)
}

/** Long notation for a move the rules did not allow, such as `Ng1-e5` or `e2-e5`. */
export function longNotation(fen: string, move: SquareMove): string {
  const piece = parseFen(fen).squares[squareIndex(move.from)]
  const letter = piece && piece.toLowerCase() !== 'p' ? piece.toUpperCase() : ''
  const promotion = move.promotion ? `=${move.promotion.toUpperCase()}` : ''
  return `${letter}${move.from}-${move.to}${promotion}`
}

/** The board as text, for a model that is shown the position. */
export function diagram(fen: string): string {
  const { squares } = parseFen(fen)
  const header = '  a b c d e f g h'
  const lines = [header]
  for (let r = 0; r < 8; r++) {
    const rank = 8 - r
    const row = squares.slice(r * 8, r * 8 + 8).map((p) => p ?? '.')
    lines.push(`${rank} ${row.join(' ')} ${rank}`)
  }
  lines.push(header)
  return lines.join('\n')
}
