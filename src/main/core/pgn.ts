// A game as PGN, the format every chess program reads.

import { START_FEN, competitorOf, moveNumberOf, type GameSnapshot } from '@shared/types'

const TERMINATION_WORDS: Record<string, string> = {
  checkmate: 'checkmate',
  stalemate: 'stalemate',
  'insufficient-material': 'insufficient material',
  'fifty-move-rule': 'fifty-move rule',
  'threefold-repetition': 'threefold repetition',
  'move-cap': 'move cap reached',
  'illegal-move-forfeit': 'forfeit by illegal move',
  'king-captured': 'king captured after an illegal move',
  'admin-decision': 'decided by the organiser',
  aborted: 'aborted',
  error: 'stopped by an error',
  unknown: 'not recorded'
}

function header(name: string, value: string): string {
  return `[${name} "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`
}

function pgnDate(ms: number): string {
  const d = new Date(ms)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}.${two(d.getUTCMonth() + 1)}.${two(d.getUTCDate())}`
}

function evalComment(move: GameSnapshot['moves'][number]): string {
  const e = move.eval
  if (!e) return ''
  if (e.mate !== undefined) return ` { [%eval #${e.mate}] }`
  if (e.cp !== undefined) return ` { [%eval ${(e.cp / 100).toFixed(2)}] }`
  return ''
}

/**
 * PGN cannot hold a move the rules do not allow. If one was let stand, the moves stop there
 * with a note; the JSON file has the rest.
 */
export function toPgn(game: GameSnapshot): string {
  const result = game.result ?? '*'
  const headers = [
    header('Event', game.config.openingName ? `AI Chess: ${game.config.openingName}` : 'AI Chess'),
    header('Site', 'AI Chess'),
    header('Date', pgnDate(game.startedAt ?? game.createdAt)),
    header('Round', '-'),
    header('White', competitorOf(game, 'w').label),
    header('Black', competitorOf(game, 'b').label),
    header('Result', result)
  ]
  if (game.startFen !== START_FEN) {
    headers.push(header('SetUp', '1'), header('FEN', game.startFen))
  }
  if (game.termination) {
    headers.push(header('Termination', TERMINATION_WORDS[game.termination] ?? game.termination))
  }

  const parts: string[] = []
  let needsNumber = true
  for (const move of game.moves) {
    if (!move.legal) {
      parts.push(
        `{ ${move.color === 'w' ? 'White' : 'Black'} played the illegal move ${move.san}, which was let stand. The rest of the game is in the JSON file. }`
      )
      break
    }
    const number = moveNumberOf(move)
    if (move.color === 'w') parts.push(`${number}.`)
    else if (needsNumber) parts.push(`${number}...`)
    const comment = evalComment(move)
    parts.push(move.san + comment)
    needsNumber = comment !== ''
  }
  parts.push(result)

  // Wrapped at 80 columns, as the PGN standard asks.
  const lines: string[] = []
  let line = ''
  for (const part of parts) {
    if (line && line.length + 1 + part.length > 80) {
      lines.push(line)
      line = part
    } else {
      line = line ? `${line} ${part}` : part
    }
  }
  if (line) lines.push(line)
  return `${headers.join('\n')}\n\n${lines.join('\n')}\n`
}
