// What the window shows that is worked out from a game alone. Kept out of the window's own code
// so it can be tested without one.

import {
  START_FEN,
  isLlmRoute,
  type Color,
  type GameSnapshot,
  type MoveClass,
  type MoveEval,
  type MoveRecord,
  type Piece,
  type Why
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

/** How a game stands for one side, in a word. */
export function standing(win: number, side: Color): string {
  const mine = side === 'w' ? win : 100 - win
  if (mine >= 85) return 'winning'
  if (mine >= 60) return 'better'
  if (mine > 40) return 'level'
  return mine > 15 ? 'worse' : 'losing'
}

const PIECE_NAMES: Record<Piece, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen'
}

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']

function moveCount(moves: number): string {
  return `${NUMBERS[moves] ?? moves} move${moves === 1 ? '' : 's'}`
}

/** `a rook and two pawns`. */
function pieceList(pieces: Piece[]): string {
  const names = (['q', 'r', 'b', 'n', 'p'] as Piece[]).flatMap((piece) => {
    const many = pieces.filter((p) => p === piece).length
    if (!many) return []
    return [
      many === 1 ? `a ${PIECE_NAMES[piece]}` : `${NUMBERS[many] ?? many} ${PIECE_NAMES[piece]}s`
    ]
  })
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : names.join('')
}

const DRAWN: Record<Extract<Why, { kind: 'draws' }>['how'], string> = {
  repetition: 'by repeating the position',
  stalemate: 'by stalemate',
  'insufficient-material': 'by leaving too few pieces to win with',
  'fifty-move-rule': 'by the fifty-move rule'
}

/**
 * Why a move was marked down, in words, with the line of play it rests on. Undefined for a move
 * that was not marked, or was judged before reasons were kept.
 */
export function whyWords(verdict: MoveEval | undefined): string | undefined {
  const why = verdict?.why
  if (!verdict || !why) return undefined
  const answer = verdict.line?.length ? `: ${verdict.line.join(' ')}.` : '.'
  const better = verdict.bestLine?.length ? `: ${verdict.bestLine.join(' ')}.` : '.'
  switch (why.kind) {
    case 'draws':
      return `It draws a game it was ahead in, ${DRAWN[why.how]}.`
    case 'allows-mate':
      return `It allows mate in ${why.moves}${answer}`
    case 'missed-mate':
      return `It missed mate in ${why.moves}${better}`
    case 'hangs-moved':
      return `The ${PIECE_NAMES[why.piece]} it moved to ${why.square} can be taken for ${
        why.won.length ? pieceList(why.won) : 'nothing'
      }${answer}`
    case 'hangs':
      return `It leaves the ${PIECE_NAMES[why.piece]} on ${why.square} to be taken${answer}`
    case 'loses': {
      const time = `in ${moveCount(why.moves)}`
      if (why.promotes && !why.lost.length) {
        return `It lets a pawn become a ${PIECE_NAMES[why.promotes]} ${time}${answer}`
      }
      const price = why.won.length ? ` for ${pieceList(why.won)}` : ''
      return `It loses ${pieceList(why.lost)}${price} ${time}${answer}`
    }
    case 'missed-win': {
      if (why.promotes && !why.won.length) {
        return `It missed making a ${PIECE_NAMES[why.promotes]}${better}`
      }
      const price = why.lost.length ? ` for ${pieceList(why.lost)}` : ''
      return `It missed winning ${pieceList(why.won)}${price}${better}`
    }
    case 'position':
      if (why.material === 'unsettled') {
        return `The engine's line ends in the middle of an exchange${answer}`
      }
      return why.material === 'anyway'
        ? `It loses no more pieces than the engine's own choice does${answer} It is the position that is worse.`
        : `No material is lost in the engine's line${answer} It is the position that is worse.`
  }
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
