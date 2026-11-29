// Turning an engine's scores into what a person wants to know about a move: how much it gave
// away, and whether that makes it an inaccuracy, a mistake or a blunder. The formulas are the
// ones Lichess publishes for its own analysis.

import type { Color, MoveClass, MoveEval } from '@shared/types'
import type { EngineScore } from './uci'

/** How a position stands, from White's side. */
export interface PositionEval {
  /** White's chance of winning, 0 to 100. */
  win: number
  cp?: number
  /** Moves to mate: positive when White mates, 0 when the game is already over by mate. */
  mate?: number
  /** The engine's choice in this position. */
  bestMove?: string
  /** How it expects play to go on, as squares, its choice first. */
  line?: string[]
  depth: number
}

/** A winning chance, 0 to 100, for a score in centipawns from one side's point of view. */
export function winPercentFromCp(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
}

/** Turns an engine's score, which is for the side to move, into White's view of the position. */
export function fromSideToMove(
  score: EngineScore,
  turn: Color,
  depth = 0,
  bestMove?: string,
  line?: string[]
): PositionEval {
  const sign = turn === 'w' ? 1 : -1
  const rest = { bestMove, depth, ...(line ? { line } : {}) }
  if (score.mate !== undefined) {
    const mate = score.mate * sign
    return { win: mate > 0 ? 100 : 0, mate, ...rest }
  }
  const cp = (score.cp ?? 0) * sign
  return { win: winPercentFromCp(cp), cp, ...rest }
}

/** A position where the game has already ended. */
export function finalEval(result: '1-0' | '0-1' | '1/2-1/2', byMate: boolean): PositionEval {
  if (result === '1/2-1/2') return { win: 50, cp: 0, depth: 0 }
  return { win: result === '1-0' ? 100 : 0, ...(byMate ? { mate: 0 } : {}), depth: 0 }
}

/** How good a move was, 0 to 100, from the winning chance its player had before and after it. */
export function accuracyOf(winBefore: number, winAfter: number): number {
  const lost = Math.max(0, winBefore - winAfter)
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * lost) - 3.1669))
}

export function classOf(winLost: number, playedBest: boolean): MoveClass {
  if (winLost >= 30) return 'blunder'
  if (winLost >= 20) return 'mistake'
  if (winLost >= 10) return 'inaccuracy'
  return playedBest ? 'best' : 'good'
}

/** The engine's view of one move, from how the position stood before it and after it. */
export function judgeMove(
  mover: Color,
  playedUci: string,
  before: PositionEval,
  after: PositionEval
): MoveEval {
  const mine = (position: PositionEval): number =>
    mover === 'w' ? position.win : 100 - position.win
  const winLoss = Math.max(0, mine(before) - mine(after))
  return {
    win: after.win,
    cp: after.cp,
    mate: after.mate,
    bestMove: before.bestMove,
    ...(after.bestMove ? { nextBest: after.bestMove } : {}),
    winLoss,
    accuracy: accuracyOf(mine(before), mine(after)),
    class: classOf(winLoss, before.bestMove !== undefined && before.bestMove === playedUci),
    depth: after.depth
  }
}
