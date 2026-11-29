// Why a move was marked down: worked out from the engine's own lines of play and from counting
// the pieces along them, and from nothing else. Where they show no reason, that is what is said.

import type { Color, MoveRecord, Piece, Why } from '@shared/types'
import { other } from '@shared/types'
import { parseFen, pieceColor, squareIndex } from '../core/board'
import { positionStatus, tryMove, turnOf } from '../core/rules'
import type { PositionEval } from './judge'

/** How many moves of a line are kept and counted along. */
export const LINE_LENGTH = 8

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

interface LineMove {
  san: string
  by: Color
  from: string
  to: string
  fenAfter: string
  /** The piece it took, and the square that piece stood on. */
  took?: { piece: Piece; square: string }
  promotes?: Piece
}

/** Plays a line of squares from a position, stopping at the first the rules refuse. */
export function walk(fen: string, line: string[] | undefined, length: number): LineMove[] {
  const out: LineMove[] = []
  let at = fen
  for (const uci of (line ?? []).slice(0, length)) {
    const move = tryMove(at, uci)
    if (!move) break
    const [from, to] = [uci.slice(0, 2), uci.slice(2, 4)]
    const before = parseFen(at).squares
    const mover = before[squareIndex(from)]
    let target = before[squareIndex(to)]
    let square = to
    if (!target && mover?.toLowerCase() === 'p' && from[0] !== to[0]) {
      // Taken in passing: the pawn stands beside the square, not on it.
      square = to[0] + from[1]
      target = before[squareIndex(square)]
    }
    out.push({
      san: move.san,
      by: turnOf(at),
      from,
      to,
      fenAfter: move.fenAfter,
      ...(target ? { took: { piece: target.toLowerCase() as Piece, square } } : {}),
      ...(uci[4] ? { promotes: uci[4] as Piece } : {})
    })
    at = move.fenAfter
  }
  return out
}

/** One side's material less the other's, in pawns. */
function balance(fen: string, side: Color): number {
  let sum = 0
  for (const piece of parseFen(fen).squares) {
    if (!piece) continue
    const value = VALUE[piece.toLowerCase()] ?? 0
    sum += pieceColor(piece) === side ? value : -value
  }
  return sum
}

interface Count {
  /** Material gained or lost by the mover, in pawns, since before the move. */
  net: number
  /** The same at the end of the line, where an exchange may still be going on. */
  tail: number
  lost: { piece: Piece; square: string; by: LineMove }[]
  won: Piece[]
  /** A pawn the opponent made into this, or the mover did, by the time of the count. */
  promoted: { by: Color; piece: Piece } | undefined
  /** How many moves of the line it took, up to the last that changed the material. */
  plies: number
}

/**
 * What a line costs or brings the mover, counted where no capture is in the air: the last point
 * where the move just made was quiet and the next is too. Null when the line has no such point.
 */
function count(
  fenBefore: string,
  mover: Color,
  opening: LineMove[],
  line: LineMove[],
  /** The move of the line after those counted along, if the engine gave one. */
  next: LineMove | undefined
): Count | null {
  const quiet = (move: LineMove | undefined): boolean => !move || (!move.took && !move.promotes)
  let end = -1
  for (let k = line.length; k >= 1; k--) {
    const following = k < line.length ? line[k] : next
    if (quiet(line[k - 1]) && quiet(following)) {
      end = k
      break
    }
  }
  // A line that stops because the game does is settled, whatever its last move was.
  const last = line[line.length - 1]
  if (last && !next && positionStatus(last.fenAfter).over) end = line.length
  if (end < 0) return null

  const played = [...opening, ...line.slice(0, end)]
  const result: Count = {
    net: balance(played[played.length - 1].fenAfter, mover) - balance(fenBefore, mover),
    tail: balance(line[line.length - 1].fenAfter, mover) - balance(fenBefore, mover),
    lost: [],
    won: [],
    promoted: undefined,
    plies: 0
  }
  line.slice(0, end).forEach((move, index) => {
    if (move.took || move.promotes) result.plies = index + 1
  })
  for (const move of played) {
    if (move.promotes) result.promoted ??= { by: move.by, piece: move.promotes }
    if (!move.took) continue
    if (move.by === mover) result.won.push(move.took.piece)
    else result.lost.push({ ...move.took, by: move })
  }
  return result
}

/** Takes out what was exchanged like for like, so a knight for a knight is not told. */
function cancel(lost: Piece[], won: Piece[]): { lost: Piece[]; won: Piece[] } {
  const left = [...lost]
  const kept: Piece[] = []
  for (const piece of won) {
    const at = left.indexOf(piece)
    if (at >= 0) left.splice(at, 1)
    else kept.push(piece)
  }
  const bySize = (a: Piece, b: Piece): number => VALUE[b] - VALUE[a]
  return { lost: left.sort(bySize), won: kept.sort(bySize) }
}

export interface Reason {
  line: string[]
  bestLine: string[]
  why: Why
}

/**
 * Why a move was marked down. `drewTheGame` is for a draw the position alone does not show.
 * The first of these that fits is the one told: a game drawn from ahead, a mate allowed, a mate
 * missed, a piece lost, material missed, or none of them.
 */
export function reasonFor(
  move: Pick<MoveRecord, 'color' | 'uci' | 'fenBefore' | 'fenAfter'>,
  before: PositionEval,
  after: PositionEval,
  drewTheGame = false
): Reason {
  const mover = move.color
  const sign = mover === 'w' ? 1 : -1
  // One move further than is kept is looked at, to see whether a capture is still to come.
  const answer = walk(move.fenAfter, after.line, LINE_LENGTH + 1)
  const better = walk(move.fenBefore, before.line, LINE_LENGTH + 1)
  const kept = answer.slice(0, LINE_LENGTH)
  const keptBetter = better.slice(0, LINE_LENGTH)
  const told = (why: Why): Reason => ({
    line: kept.map((m) => m.san),
    bestLine: keptBetter.map((m) => m.san),
    why
  })

  if (drewTheGame) return told({ kind: 'draws', how: 'repetition' })
  const status = positionStatus(move.fenAfter)
  if (status.over && status.result === '1/2-1/2') {
    return told({
      kind: 'draws',
      how: status.termination as 'stalemate' | 'insufficient-material' | 'fifty-move-rule'
    })
  }

  if (after.mate !== undefined && after.mate * sign < 0) {
    return told({ kind: 'allows-mate', moves: Math.abs(after.mate) })
  }
  const hadMate = before.mate !== undefined && before.mate * sign > 0
  const hasMate = after.mate !== undefined && after.mate * sign >= 0
  if (hadMate && !hasMate) return told({ kind: 'missed-mate', moves: Math.abs(before.mate!) })

  const opening = walk(move.fenBefore, [move.uci], 1)
  const cost = count(move.fenBefore, mover, opening, kept, answer[LINE_LENGTH])
  const best = count(move.fenBefore, mover, [], keptBetter, better[LINE_LENGTH])
  const bestNet = best?.net ?? 0

  // What is lost at the last settled point may be won back in the exchange after it, and what is
  // won may be lost again: then nothing is claimed either way.
  const lossHolds = cost !== null && cost.tail < 0 && cost.tail < bestNet
  if (cost && cost.net < 0 && cost.net < bestNet && lossHolds) {
    const { lost, won } = cancel(
      cost.lost.map((l) => l.piece),
      cost.won
    )
    const first = kept[0]
    const landed = move.uci.slice(2, 4)
    // Taken at once, and not in an even exchange that something else is lost after.
    const taken = first?.took?.square === landed && first.by === other(mover)
    if (taken && lost.includes(first.took!.piece)) {
      return told({ kind: 'hangs-moved', piece: first.took!.piece, square: landed, won })
    }
    const only = cost.lost.length === 1 && !cost.won.length ? cost.lost[0] : undefined
    const stood = only && parseFen(move.fenAfter).squares[squareIndex(only.square)]
    const untouched =
      only &&
      stood?.toLowerCase() === only.piece &&
      pieceColor(stood) === mover &&
      !kept.some((m) => m !== only.by && m.by === mover && m.to === only.square)
    if (only && untouched) {
      return told({ kind: 'hangs', piece: only.piece, square: only.square })
    }
    return told({
      kind: 'loses',
      lost,
      won,
      ...(cost.promoted && cost.promoted.by !== mover ? { promotes: cost.promoted.piece } : {}),
      moves: Math.ceil(cost.plies / 2)
    })
  }

  if (best && best.net > 0 && best.tail > 0 && best.net > (cost?.net ?? 0)) {
    const { lost, won } = cancel(
      best.lost.map((l) => l.piece),
      best.won
    )
    return told({
      kind: 'missed-win',
      won,
      lost,
      ...(best.promoted?.by === mover ? { promotes: best.promoted.piece } : {})
    })
  }

  return told({
    kind: 'position',
    material:
      !cost || (cost.net < 0 && cost.net < bestNet) ? 'unsettled' : cost.net < 0 ? 'anyway' : 'none'
  })
}
