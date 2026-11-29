// Everything a model is told. Kept in one place so both sides of a game get the same words,
// and so a change to them is one diff.

import type { Color, InfoLevel, MoveRecord } from '@shared/types'
import { colorName, moveNumberOf, other } from '@shared/types'
import { diagram } from './board'

export interface PromptOptions {
  color: Color
  infoLevel: InfoLevel
  commentary: boolean
}

const WHAT_YOU_ARE_TOLD: Record<InfoLevel, string> = {
  blind:
    "You are told only your opponent's moves, one at a time. You are not shown the board, so keep track of the position yourself.",
  moves: 'Each turn you are given every move played so far. You are not shown the board.',
  board:
    'Each turn you are given the current position, as FEN and as a diagram, and every move played so far.',
  'board+legal':
    'Each turn you are given the current position, as FEN and as a diagram, every move played so far, and the list of legal moves.'
}

export function systemPrompt(opts: PromptOptions): string {
  const format = opts.commentary
    ? 'Reply with two lines: `WHY: <one short sentence on your reasoning>` and then `MOVE: <your move>`.'
    : 'Reply with one line and nothing else: `MOVE: <your move>`.'
  return [
    `You are playing a game of chess as ${colorName(opts.color)}.`,
    WHAT_YOU_ARE_TOLD[opts.infoLevel],
    `${format} Write the move in standard algebraic notation, for example \`MOVE: Nf3\`, \`MOVE: exd5\`, \`MOVE: O-O\` or \`MOVE: e8=Q\`. Give exactly one move.`,
    'Play from your own judgement. Do not use tools, run code or consult anything outside this conversation.'
  ].join('\n')
}

/** `1. e4 e5 2. Nf3`, numbered from the position each move was played in. */
export function moveListText(moves: Pick<MoveRecord, 'san' | 'color' | 'fenBefore'>[]): string {
  if (!moves.length) return ''
  const parts: string[] = []
  moves.forEach((move, index) => {
    const number = moveNumberOf(move)
    if (move.color === 'w') parts.push(`${number}. ${move.san}`)
    else if (index === 0) parts.push(`${number}... ${move.san}`)
    else parts.push(move.san)
  })
  return parts.join(' ')
}

export interface TurnFacts {
  color: Color
  fen: string
  /** Where the game started, when not the usual position. */
  customStartFen?: string
  /** Every move so far. */
  moves: MoveRecord[]
  /** How many of `moves` this player has already been told about (blind mode only). */
  alreadyTold: number
  legalSan: string[]
  /** Notes from the admin that this player should see every turn. */
  adminNotes: string[]
}

function describeNews(facts: TurnFacts): string {
  const fresh = facts.moves.slice(facts.alreadyTold)
  if (!fresh.length) return ''
  const opening = fresh.filter((m) => m.source === 'opening')
  const rest = fresh.filter((m) => m.source !== 'opening')
  const lines: string[] = []
  if (opening.length) {
    lines.push(`The game starts with these moves already played: ${moveListText(opening)}.`)
  }
  for (const move of rest) {
    if (move.color === facts.color) {
      // The player knows its own moves; it needs telling only when the admin moved for it.
      if (move.source === 'admin') lines.push(`The organiser played ${move.san} for you.`)
    } else {
      lines.push(`${colorName(move.color)} played ${move.san}.`)
    }
  }
  return lines.join(' ')
}

/** What a player is told when it is their turn. */
export function turnMessage(infoLevel: InfoLevel, facts: TurnFacts): string {
  const lines: string[] = []
  const first = facts.alreadyTold === 0

  if (infoLevel === 'blind') {
    if (first && facts.customStartFen) {
      lines.push(`The game starts from this position (FEN): ${facts.customStartFen}`)
    }
    const news = describeNews(facts)
    if (news) lines.push(news)
    else if (first) lines.push('The game begins.')
  } else {
    if (facts.customStartFen) {
      lines.push(`The game started from this position (FEN): ${facts.customStartFen}`)
    }
    const list = moveListText(facts.moves)
    lines.push(list ? `Moves so far: ${list}` : 'No moves have been played yet.')
    if (infoLevel === 'board' || infoLevel === 'board+legal') {
      lines.push(`Position (FEN): ${facts.fen}`)
      lines.push(
        `${diagram(facts.fen)}\nUppercase letters are White's pieces, lowercase are Black's.`
      )
    }
    if (infoLevel === 'board+legal') {
      lines.push(`Legal moves: ${facts.legalSan.join(', ')}`)
    }
  }

  for (const note of facts.adminNotes) lines.push(`Note from the organiser: ${note}`)
  lines.push(`You are ${colorName(facts.color)}. It is your move.`)
  return lines.join('\n\n')
}

export interface RetryFacts {
  /** The move that was refused, or '' when none was found in the reply. */
  moveText: string
}

/**
 * What a player is told after an answer that was not a legal move. In blind mode it says only
 * that the move is illegal, never why, so the retry gives nothing away about the position.
 */
export function retryMessage(infoLevel: InfoLevel, retry: RetryFacts): string {
  if (!retry.moveText) {
    return 'I could not find a move in your reply. Reply with a line of the form `MOVE: <your move>`.'
  }
  if (infoLevel === 'blind') {
    return `${retry.moveText} is not a legal move. Give a different move, as \`MOVE: <your move>\`.`
  }
  return `${retry.moveText} is not a legal move in this position. Give a legal move, as \`MOVE: <your move>\`.`
}

/**
 * Asks a model playing blind where it thinks the pieces are. `since` is the moves played since it
 * was last told the position. It is asked of a copy of its conversation, and tells it nothing.
 */
export function recallQuestion(since: string): string {
  return [
    "This is a side conversation with the game's organiser. It is not part of the game: do not give a move.",
    ...(since
      ? [`These moves have been played since you were last told the position: ${since}`]
      : []),
    'Give the position as you remember it now, as FEN, on one line and nothing else: `FEN: <the position>`.'
  ].join('\n\n')
}

/** The opening words of a side conversation, for a player with no running session to branch from. */
export function sideChatPreamble(color: Color, facts: TurnFacts): string {
  const list = moveListText(facts.moves)
  return [
    `This is a side conversation about the chess game you are playing as ${colorName(color)} against ${colorName(other(color))}. It is not part of the game: do not give a move unless asked.`,
    list ? `Moves so far: ${list}` : 'No moves have been played yet.',
    `Position (FEN): ${facts.fen}`
  ].join('\n\n')
}
