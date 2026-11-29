import { colorName } from '@shared/types'
import type {
  Color,
  GameSnapshot,
  MoveClass,
  MoveEval,
  SeatState,
  Termination,
  Usage
} from '@shared/types'

/** `0:07`, `2:15`, `1:02:09`. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const two = (n: number): string => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

/** `1.3 s`, `48 s`, `2 min 5 s`. */
export function duration(ms: number | undefined): string {
  if (ms === undefined) return ''
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`
}

/** Dollars with enough places to show a fraction of a cent. */
export function money(usd: number): string {
  if (usd === 0) return '$0'
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  if (usd < 1) return `$${usd.toFixed(3)}`
  return `$${usd.toFixed(2)}`
}

export function count(n: number): string {
  return n.toLocaleString('en-GB')
}

/** `1,200 in, 80 out`, with how much of what came out was thinking where a route says. */
export function tokens(usage: Usage): string {
  const thinking = usage.reasoningTokens ? ` (${count(usage.reasoningTokens)} thinking)` : ''
  return `${count(usage.inputTokens)} in, ${count(usage.outputTokens)} out${thinking}`
}

export function seatCost(seat: SeatState): string {
  if (seat.spec.route.endsWith('-cli')) return 'Subscription'
  if (!seat.spec.route.endsWith('-api')) return ''
  return seat.costUnknown ? `${money(seat.costUsd)} + unpriced` : money(seat.costUsd)
}

const HOW_IT_ENDED: Record<Termination, string> = {
  checkmate: 'by checkmate',
  stalemate: 'by stalemate',
  'insufficient-material': 'by insufficient material',
  'fifty-move-rule': 'by the fifty-move rule',
  'threefold-repetition': 'by threefold repetition',
  'move-cap': 'at the move cap',
  'illegal-move-forfeit': 'by forfeit on an illegal move',
  'king-captured': 'by capturing the king',
  'admin-decision': 'by your decision',
  aborted: 'aborted',
  error: 'stopped by an error',
  unknown: ''
}

export function resultLine(game: GameSnapshot): string {
  const how = game.termination ? HOW_IT_ENDED[game.termination] : ''
  if (game.result === '1-0') return `White wins ${how}`
  if (game.result === '0-1') return `Black wins ${how}`
  if (game.result === '1/2-1/2') return `Draw ${how}`
  if (game.termination === 'aborted') return 'Game aborted'
  return 'Game stopped by an error'
}

/** Why a game does not count for ratings, or null when it does. */
export function unratedReason(game: GameSnapshot): string | null {
  return game.result ? bentReason(game) : 'It has no result.'
}

/** What has already stopped a game counting for ratings, whether or not it is over. */
export function bentReason(game: GameSnapshot): string | null {
  if (game.flags.toolUse) return 'A model used a tool.'
  if (game.flags.illegalPlayed) return 'An illegal move was let stand.'
  if (game.flags.interfered) return "You spoke into a model's game."
  if (game.flags.adminAltered) return 'You changed the course of the game.'
  if (game.flags.imported) return 'It was brought in from a PGN file.'
  return null
}

export function scoreWord(result: GameSnapshot['result']): string {
  if (result === '1/2-1/2') return '½–½'
  return result ? result.replace('-', '–') : '–'
}

/** `+1.3`, `-0.4`, `+M3` (White mates in three), `#` (the move was mate). */
export function evalLabel(e: Pick<MoveEval, 'cp' | 'mate' | 'win'>): string {
  if (e.mate !== undefined) {
    if (e.mate === 0) return '#'
    return `${e.mate > 0 ? '+' : '-'}M${Math.abs(e.mate)}`
  }
  if (e.cp === undefined) return e.win === 50 ? '0.0' : e.win > 50 ? '+' : '-'
  // Rounded first, so a hair's advantage reads as level and not as `-0.0`.
  const pawns = Math.round(e.cp / 10) / 10
  if (pawns === 0) return '0.0'
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`
}

/** The mark chess writers put after a move: `?!` an inaccuracy, `?` a mistake, `??` a blunder. */
export function classMark(c: MoveClass | undefined): string {
  return c === 'blunder' ? '??' : c === 'mistake' ? '?' : c === 'inaccuracy' ? '?!' : ''
}

export function dateTime(ms: number): string {
  return new Date(ms).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export const STOPS_COUNTING = 'The game stops counting for ratings.'

/** Whose turn a person is told it is: theirs, unless both seats are people. */
export function turnWords(game: GameSnapshot, color: Color): string {
  const seat = color === 'w' ? game.white : game.black
  const opponent = color === 'w' ? game.black : game.white
  return seat.spec.route === 'human' && opponent.spec.route !== 'human'
    ? 'Your move'
    : `${colorName(color)} to move`
}
