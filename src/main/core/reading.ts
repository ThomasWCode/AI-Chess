// Reading what a player wrote: first finding the move in a reply, then, when the rules refuse
// it, working out which piece was meant so the admin can let it stand.

import type { Color, SquareMove } from '@shared/types'
import { parseFen, pieceColor, squareIndex, squareName } from './board'

export interface FoundMove {
  /** The move as written, tidied of punctuation. '' when none was found. */
  moveText: string
  /** The model's line of reasoning, when it gave one. */
  comment?: string
}

// A move in standard, long or square notation, loosely: enough to pick one out of a sentence.
const MOVE_SHAPE =
  /(?:[KQRBN]?[a-h]?[1-8]?[x-]?[a-h][1-8](?:=?[QRBNqrbn])?|[O0](?:-[O0]){1,2})[+#]?/g

function tidy(token: string): string {
  return (
    token
      .trim()
      // Markdown and quotes in front of the move.
      .replace(/^[`*_"'([{<\s]+/, '')
      // A move number in front: `12.` or `12...`.
      .replace(/^\d+\s*\.+\s*/, '')
      // Behind it, in any order and any mix: closing Markdown and quotes, annotations and
      // sentence punctuation. Taken together, so `**Nf3**.` loses the stars as well as the stop.
      .replace(/[`*_"')\]}>\s!?.,;:]+$/, '')
      .trim()
  )
}

/**
 * Finds the move in a reply. Players are asked to end with `MOVE: <move>`; a reply that is
 * only a move, a JSON object with a `move` field, or a sentence ending in a move is read too.
 */
export function findMove(reply: string): FoundMove {
  const text = reply.trim()
  const why = /^\s*WHY\s*:\s*(.+)$/im.exec(text)
  const comment = why ? why[1].trim() : undefined

  const marked = [...text.matchAll(/MOVE\s*[:=]\s*([^\n]*)/gi)]
  if (marked.length) {
    const rest = marked[marked.length - 1][1]
    const token = tidy(rest.split(/\s+/).find((part) => tidy(part)) ?? '')
    if (token) return { moveText: token, comment }
  }

  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as { move?: unknown; why?: unknown }
      if (typeof parsed.move === 'string' && tidy(parsed.move)) {
        return {
          moveText: tidy(parsed.move),
          comment: typeof parsed.why === 'string' ? parsed.why : comment
        }
      }
    } catch {
      // Not JSON after all.
    }
  }

  const whole = tidy(text)
  if (whole && !/\s/.test(whole) && whole.length <= 10) return { moveText: whole, comment }

  const shaped = text.match(MOVE_SHAPE)
  if (shaped) return { moveText: tidy(shaped[shaped.length - 1]), comment }
  return { moveText: '', comment }
}

const SQUARES_ONLY = /^([a-h][1-8])[-x]?([a-h][1-8])(?:=?([qrbn]))?$/i
const LONG = /^([KQRBN])([a-h][1-8])[-x]?([a-h][1-8])$/
const STANDARD = /^([KQRBN])?([a-h])?([1-8])?x?([a-h][1-8])(?:=?([QRBNqrbn]))?$/
const CASTLE = /^[O0]-[O0](-[O0])?$/i

function promotionOf(letter: string | undefined): SquareMove['promotion'] {
  const lower = letter?.toLowerCase()
  return lower === 'q' || lower === 'r' || lower === 'b' || lower === 'n' ? lower : undefined
}

/** Whether a piece of this kind could go from one square to another on an empty board. */
function reaches(kind: string, color: Color, from: number, to: number, capture: boolean): boolean {
  const df = (to % 8) - (from % 8)
  const dr = Math.floor(from / 8) - Math.floor(to / 8) // positive is up the board, towards rank 8
  const adf = Math.abs(df)
  const adr = Math.abs(dr)
  switch (kind) {
    case 'n':
      return (adf === 1 && adr === 2) || (adf === 2 && adr === 1)
    case 'b':
      return adf === adr && adf > 0
    case 'r':
      return (adf === 0) !== (adr === 0)
    case 'q':
      return (adf === adr && adf > 0) || (adf === 0) !== (adr === 0)
    case 'k':
      return Math.max(adf, adr) === 1
    case 'p': {
      const forward = color === 'w' ? dr : -dr
      if (capture) return adf === 1 && forward === 1
      const fromRank = 8 - Math.floor(from / 8)
      const onHome = color === 'w' ? fromRank === 2 : fromRank === 7
      return adf === 0 && (forward === 1 || (forward === 2 && onHome))
    }
    default:
      return false
  }
}

/**
 * Works out which squares a move the rules refused was meant to go between, for the side to
 * move. Returns null when it cannot tell: no such piece, or more than one that fits.
 */
export function readAsSquares(fen: string, moveText: string): SquareMove | null {
  const text = moveText.trim().replace(/[+#!?]+$/g, '')
  const state = parseFen(fen)
  const mover = state.turn

  if (CASTLE.test(text)) {
    const rank = mover === 'w' ? '1' : '8'
    const king = state.squares[squareIndex(`e${rank}`)]
    if (!king || king.toLowerCase() !== 'k' || pieceColor(king) !== mover) return null
    const long = text.length > 3
    return { from: `e${rank}`, to: `${long ? 'c' : 'g'}${rank}` }
  }

  const long = LONG.exec(text)
  if (long) {
    return state.squares[squareIndex(long[2])] ? { from: long[2], to: long[3] } : null
  }

  // Squares alone, `e2e5`: checked before standard notation, which would read `b1c3` as a
  // bishop move. A lone lowercase `b` in front of a square is a pawn's file, not a bishop.
  const squares = SQUARES_ONLY.exec(text)
  if (squares) {
    const from = squares[1].toLowerCase()
    const to = squares[2].toLowerCase()
    if (!state.squares[squareIndex(from)]) return null
    return { from, to, promotion: promotionOf(squares[3]) }
  }

  const standard = STANDARD.exec(text)
  if (!standard) return null
  const [, letter, givenFile, rank, target, promo] = standard
  const kind = (letter ?? 'p').toLowerCase()
  const to = squareIndex(target)
  const capture = text.includes('x')
  // A pawn move with no capture stays on its file, so `e5` means a pawn on the e-file.
  const file = givenFile ?? (kind === 'p' && !capture ? target[0] : undefined)

  let candidates: number[] = []
  state.squares.forEach((piece, index) => {
    if (!piece || pieceColor(piece) !== mover || piece.toLowerCase() !== kind) return
    const name = squareName(index)
    if (file && name[0] !== file) return
    if (rank && name[1] !== rank) return
    if (index === to) return
    candidates.push(index)
  })
  if (candidates.length > 1) {
    const fitting = candidates.filter((from) => reaches(kind, mover, from, to, capture))
    if (fitting.length) candidates = fitting
  }
  if (kind === 'p' && candidates.length > 1) {
    // Several pawns could be meant; the nearest one on the way to the square is the natural reading.
    const nearest = Math.min(...candidates.map((from) => Math.abs(from - to)))
    candidates = candidates.filter((from) => Math.abs(from - to) === nearest)
  }
  if (candidates.length !== 1) return null
  return { from: squareName(candidates[0]), to: target, promotion: promotionOf(promo) }
}
