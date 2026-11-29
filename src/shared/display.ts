// What the window shows that is worked out from a game alone. Kept out of the window's own code
// so it can be tested without one.

import {
  START_FEN,
  isLlmRoute,
  type GameSnapshot,
  type MoveClass,
  type MoveEval,
  type MoveRecord
} from './types'

export interface GraphPoint {
  ply: number
  x: number
  y: number
  class?: MoveClass
}

/** A stretch of moves that have all been judged, as a line and the shape under it. */
export interface GraphRun {
  from: number
  to: number
  line: string
  area: string
}

export interface Graph {
  points: GraphPoint[]
  /** One for each stretch of judged moves; the moves between them have not been judged. */
  runs: GraphRun[]
}

/** Where a move sits across the graph. */
export function graphX(ply: number, moves: number, width: number): number {
  return moves <= 1 ? 0 : ((ply - 1) / (moves - 1)) * width
}

/**
 * The graph of White's winning chance. Moves the engine has not judged are left out altogether,
 * so nothing is drawn where nothing is known.
 */
export function evalGraph(
  moves: Pick<MoveRecord, 'ply' | 'eval'>[],
  width: number,
  height: number
): Graph {
  const points: GraphPoint[] = []
  const runs: GraphRun[] = []
  let run: GraphPoint[] = []
  const close = (): void => {
    if (!run.length) return
    // A lone judged move between two that are not is given half a step each way, to be seen.
    const step = moves.length > 1 ? width / (moves.length - 1) : width
    const from = run.length > 1 ? run[0].x : Math.max(0, run[0].x - step / 2)
    const to = run.length > 1 ? run[run.length - 1].x : Math.min(width, run[0].x + step / 2)
    const at = (x: number, y: number): string => `${x.toFixed(2)},${y.toFixed(2)}`
    const line =
      run.length > 1
        ? run.map((p) => at(p.x, p.y)).join(' ')
        : `${at(from, run[0].y)} ${at(to, run[0].y)}`
    runs.push({ from, to, line, area: `${at(from, height)} ${line} ${at(to, height)}` })
    run = []
  }
  for (const move of moves) {
    if (!move.eval) {
      close()
      continue
    }
    const point: GraphPoint = {
      ply: move.ply,
      x: graphX(move.ply, moves.length, width),
      y: height - (move.eval.win / 100) * height,
      class: move.eval.class
    }
    points.push(point)
    run.push(point)
  }
  close()
  return { points, runs }
}

/** What the engine's bar shows, and whether it is an earlier figure held until a new one comes. */
export interface BarView {
  eval: Pick<MoveEval, 'win' | 'cp' | 'mate' | 'depth'>
  held: boolean
}

/**
 * The figure for the bar with a move on show. While that move waits to be judged it is the last
 * figure the engine gave. Undefined where the engine has no view to give: the start of a game
 * from a position of its own, and anything after an illegal move it could not judge.
 */
export function barView(
  game: Pick<GameSnapshot, 'moves' | 'startFen'>,
  ply: number
): BarView | undefined {
  for (let at = ply; at >= 1; at--) {
    const move = game.moves[at - 1]
    if (!move) return undefined
    if (move.eval) return { eval: move.eval, held: at !== ply }
    if (!move.legal) return undefined
  }
  // The usual starting position is level. Any other may be won or lost before it begins, and
  // the engine's view of it is not kept.
  if (game.startFen !== START_FEN) return undefined
  return { eval: { win: 50, cp: 0 }, held: ply !== 0 }
}

/** Why the last move cannot be taken back, or null when it can. */
export function whyNoTakeBack(
  game: Pick<GameSnapshot, 'status' | 'moves' | 'white' | 'black'>
): string | null {
  if (game.status === 'finished' || game.status === 'interrupted') return 'The game is over.'
  const last = game.moves[game.moves.length - 1]
  if (!last || last.source === 'opening') return 'There is no move to take back.'
  for (const seat of [game.white, game.black]) {
    if (isLlmRoute(seat.spec.route) && (seat.spec.infoLevel ?? 'board') === 'blind') {
      return `${seat.label} plays blind, so its memory of the move cannot be undone.`
    }
  }
  return null
}
