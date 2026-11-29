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
  type ThinkingText,
  type TranscriptEntry,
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

const PIECES: Piece[] = ['q', 'r', 'b', 'n', 'p']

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
  const names = PIECES.flatMap((piece) => {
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

/** Why a move was marked down: the words, the line of play they rest on, and what follows it. */
export interface WhyParts {
  words: string
  line: string[]
  /** Whether the line starts after the move, or in place of it. */
  from: 'answer' | 'better'
  after?: string
}

/** Undefined for a move that was not marked, or was judged before reasons were kept. */
export function whyParts(verdict: MoveEval | undefined): WhyParts | undefined {
  const why = verdict?.why
  if (!verdict || !why) return undefined
  const answer = (words: string, after?: string): WhyParts => ({
    words,
    line: verdict.line ?? [],
    from: 'answer',
    ...(after ? { after } : {})
  })
  const better = (words: string): WhyParts => ({
    words,
    line: verdict.bestLine ?? [],
    from: 'better'
  })
  switch (why.kind) {
    case 'draws':
      return { ...answer(`It draws a game it was ahead in, ${DRAWN[why.how]}`), line: [] }
    case 'allows-mate':
      return answer(`It allows mate in ${why.moves}`)
    case 'missed-mate':
      return better(`It missed mate in ${why.moves}`)
    case 'hangs-moved':
      return answer(
        `The ${PIECE_NAMES[why.piece]} it moved to ${why.square} can be taken for ${
          why.won.length ? pieceList(why.won) : 'nothing'
        }`
      )
    case 'hangs':
      return answer(`It leaves the ${PIECE_NAMES[why.piece]} on ${why.square} to be taken`)
    case 'loses': {
      const time = `in ${moveCount(why.moves)}`
      if (why.promotes && !why.lost.length) {
        return answer(`It lets a pawn become a ${PIECE_NAMES[why.promotes]} ${time}`)
      }
      const price = why.won.length ? ` for ${pieceList(why.won)}` : ''
      return answer(`It loses ${pieceList(why.lost)}${price} ${time}`)
    }
    case 'missed-win': {
      if (why.promotes && !why.won.length) {
        return better(`It missed making a ${PIECE_NAMES[why.promotes]}`)
      }
      const price = why.lost.length ? ` for ${pieceList(why.lost)}` : ''
      return better(`It missed winning ${pieceList(why.won)}${price}`)
    }
    case 'position':
      if (why.material === 'unsettled') {
        return answer("The engine's line ends in the middle of an exchange")
      }
      return answer(
        why.material === 'anyway'
          ? "It loses no more pieces than the engine's own choice does"
          : "No material is lost in the engine's line",
        'It is the position that is worse.'
      )
  }
}

/** The same as one piece of text. */
export function whyWords(verdict: MoveEval | undefined): string | undefined {
  const parts = whyParts(verdict)
  if (!parts) return undefined
  const line = parts.line.length ? `: ${parts.line.join(' ')}` : ''
  return `${parts.words}${line}.${parts.after ? ` ${parts.after}` : ''}`
}

/** The pieces each side has taken by a move of the game, the biggest first. */
export function piecesTaken(
  moves: Pick<MoveRecord, 'fenBefore' | 'fenAfter' | 'color'>[],
  ply: number
): Record<Color, Piece[]> {
  const taken: Record<Color, Piece[]> = { w: [], b: [] }
  const count = (fen: string, piece: string): number => fen.split(' ')[0].split(piece).length - 1
  for (const move of moves.slice(0, ply)) {
    for (const side of ['w', 'b'] as Color[]) {
      const letter = (piece: string): string => (side === 'w' ? piece.toUpperCase() : piece)
      const gone = PIECES.map((piece) => ({
        piece,
        by: count(move.fenBefore, letter(piece)) - count(move.fenAfter, letter(piece))
      }))
      // A pawn that became another piece was not taken.
      const made = gone.filter((g) => g.by < 0).length
      for (const { piece, by } of gone) {
        const lost = piece === 'p' ? by - made : by
        for (let i = 0; i < lost; i++) taken[side === 'w' ? 'b' : 'w'].push(piece)
      }
    }
  }
  const order = (a: Piece, b: Piece): number => PIECES.indexOf(a) - PIECES.indexOf(b)
  return { w: taken.w.sort(order), b: taken.b.sort(order) }
}

/** White's material less Black's, in points. */
export function materialLead(fen: string): number {
  const points: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 }
  let sum = 0
  for (const letter of fen.split(' ')[0]) {
    const value = points[letter.toLowerCase()] ?? 0
    sum += letter === letter.toLowerCase() ? -value : value
  }
  return sum
}

/**
 * What was said for one move, out of a model's whole transcript: from the last time it was asked
 * for that move, so a request that was stopped and asked again is told once. Entries from before
 * move numbers were kept belong to no move.
 */
export function saidForMove(transcript: TranscriptEntry[], ply: number): TranscriptEntry[] {
  const mine = transcript.filter(
    (entry) =>
      entry.ply === ply - 1 &&
      (entry.kind === 'turn' || entry.kind === 'retry' || entry.kind === 'reply')
  )
  const last = mine.map((entry) => entry.kind).lastIndexOf('turn')
  return last < 0 ? mine : mine.slice(last)
}

/**
 * A piece of a model's thinking put to what came before it. Null when something in between was
 * missed, and the whole has to be asked for.
 */
export function mergeThinking(
  so: Pick<ThinkingText, 'since' | 'text'> | null,
  piece: ThinkingText
): Pick<ThinkingText, 'since' | 'text'> | null {
  const before = so?.since === piece.since ? so.text : ''
  if (piece.at > before.length) return null
  return { since: piece.since, text: before.slice(0, piece.at) + piece.text }
}

export type Sound = 'move' | 'capture' | 'check' | 'wants' | 'end'

/** The sound a change in a game makes, or null when it makes none. */
export function soundFor(
  before: Pick<GameSnapshot, 'status' | 'moves' | 'pendingIllegal' | 'capped'> | undefined,
  after: Pick<GameSnapshot, 'status' | 'moves' | 'pendingIllegal' | 'capped' | 'termination'>,
  /** Whether a series is playing it: the end of each of its games is not news. */
  series = false
): Sound | null {
  if (!before) return null
  const over = (status: GameSnapshot['status']): boolean =>
    status === 'finished' || status === 'interrupted'
  if (over(after.status)) {
    // An end the admin brought about is not news to them.
    const own = after.termination === 'admin-decision' || after.termination === 'aborted'
    return over(before.status) || own || series ? null : 'end'
  }
  const asks =
    after.status === 'awaiting-illegal-decision' &&
    (before.status !== after.status ||
      before.pendingIllegal?.attemptNumber !== after.pendingIllegal?.attemptNumber)
  if (after.capped && !before.capped) return 'wants'
  if (asks || (after.status === 'waiting-for-limit' && before.status !== after.status))
    return 'wants'
  if (after.moves.length <= before.moves.length) return null
  const last = after.moves[after.moves.length - 1]
  if (/[+#]$/.test(last.san)) return 'check'
  const pieces = (fen: string): number => fen.split(' ')[0].replace(/[^a-z]/gi, '').length
  return pieces(last.fenAfter) < pieces(last.fenBefore) ? 'capture' : 'move'
}

/** The board a model described: the last thing in its answer that is the first part of a FEN. */
export function readPlacement(text: string): string | undefined {
  // Whole words only: part of something longer is not what it said.
  const words = text.match(/[A-Za-z0-9/]+/g) ?? []
  const width = (rank: string): number =>
    [...rank].reduce((sum, letter) => sum + (Number(letter) || 1), 0)
  return words.reverse().find((word) => {
    const ranks = word.split('/')
    return (
      ranks.length === 8 && ranks.every((r) => /^[pnbrqkPNBRQK1-8]+$/.test(r) && width(r) === 8)
    )
  })
}

export interface SquareDifference {
  square: string
  /** What is there, as a FEN letter, or null for nothing. */
  real: string | null
  believed: string | null
}

function squaresOf(placement: string): (string | null)[] {
  return [...placement.replaceAll('/', '')].flatMap((letter) =>
    Number(letter) ? Array<string | null>(Number(letter)).fill(null) : [letter]
  )
}

/**
 * The squares a described board has wrong. Only where the pieces are is compared: whose move it
 * is, the castling rights and the counters can be wrong without the board having been lost.
 */
export function comparePlacements(fen: string, believed: string): SquareDifference[] {
  const real = squaresOf(fen.split(' ')[0])
  return squaresOf(believed).flatMap((piece, index) =>
    piece === real[index]
      ? []
      : [
          {
            square: 'abcdefgh'[index % 8] + String(8 - Math.floor(index / 8)),
            real: real[index] ?? null,
            believed: piece
          }
        ]
  )
}

/** `a white knight`, or `nothing`. */
export function pieceWords(letter: string | null): string {
  if (!letter) return 'nothing'
  const name = letter.toLowerCase() === 'k' ? 'king' : PIECE_NAMES[letter.toLowerCase() as Piece]
  return `a ${letter === letter.toLowerCase() ? 'black' : 'white'} ${name}`
}

/** Why a model cannot be asked where the pieces are, or null when it can. */
export function whyNoRecall(
  game: Pick<
    GameSnapshot,
    'moves' | 'white' | 'black' | 'turn' | 'thinking' | 'holding' | 'pendingIllegal'
  >,
  color: Color
): string | null {
  const seat = color === 'w' ? game.white : game.black
  if (!isLlmRoute(seat.spec.route) || (seat.spec.infoLevel ?? 'board') !== 'blind') {
    return 'It is shown the game each turn, so there is nothing to remember.'
  }
  // Its answer may reach its conversation before the copy of it is made.
  if (game.thinking?.color === color) return 'Wait until it has moved, or stop waiting for it.'
  // What it has answered is in its conversation already, and not on the board to compare with.
  if (game.pendingIllegal?.color === color || (game.holding && game.turn === color)) {
    return 'It has answered, and its move has not been played yet.'
  }
  return game.moves.some((move) => move.color === color && move.source === 'player')
    ? null
    : 'It has not made a move yet.'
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
