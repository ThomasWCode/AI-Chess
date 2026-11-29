import { describe, expect, it } from 'vitest'
import { START_FEN, type MoveRecord } from '@shared/types'
import { playLine } from './rules'
import {
  moveListText,
  recallQuestion,
  retryMessage,
  systemPrompt,
  turnMessage,
  type TurnFacts
} from './prompts'

function movesOf(sans: string[], source: MoveRecord['source'] = 'player'): MoveRecord[] {
  let fen = START_FEN
  return playLine(START_FEN, sans).map((move, index) => {
    const record: MoveRecord = {
      ply: index + 1,
      color: index % 2 === 0 ? 'w' : 'b',
      san: move.san,
      uci: move.uci,
      fenBefore: fen,
      fenAfter: move.fenAfter,
      legal: true,
      source,
      attempts: []
    }
    fen = move.fenAfter
    return record
  })
}

function facts(over: Partial<TurnFacts>): TurnFacts {
  const moves = over.moves ?? []
  return {
    color: 'w',
    fen: moves.length ? moves[moves.length - 1].fenAfter : START_FEN,
    moves,
    alreadyTold: 0,
    legalSan: ['a3', 'a4'],
    adminNotes: [],
    ...over
  }
}

describe('systemPrompt', () => {
  it('says which side, what is shown and how to answer', () => {
    const text = systemPrompt({ color: 'b', infoLevel: 'blind', commentary: false })
    expect(text).toContain('as Black')
    expect(text).toContain('You are not shown the board')
    expect(text).toContain('`MOVE: <your move>`')
    expect(text).not.toContain('WHY:')
  })

  it('asks for a line of reasoning only when commentary is on', () => {
    expect(systemPrompt({ color: 'w', infoLevel: 'board', commentary: true })).toContain('WHY:')
  })
})

describe('recallQuestion', () => {
  it('asks for the position and tells nothing of it, word for word', () => {
    expect(recallQuestion('')).toBe(
      [
        "This is a side conversation with the game's organiser. It is not part of the game: do not give a move.",
        'Give the position as you remember it now, as FEN, on one line and nothing else: `FEN: <the position>`.'
      ].join('\n\n')
    )
    expect(recallQuestion('1... e5 2. Nf3')).toContain(
      'These moves have been played since you were last told the position: 1... e5 2. Nf3'
    )
  })
})

describe('moveListText', () => {
  it('numbers the moves', () => {
    expect(moveListText(movesOf(['e4', 'e5', 'Nf3']))).toBe('1. e4 e5 2. Nf3')
  })

  it('starts with dots when the first move shown is Black’s', () => {
    expect(moveListText(movesOf(['e4', 'e5', 'Nf3']).slice(1))).toBe('1... e5 2. Nf3')
  })
})

describe('turnMessage, blind', () => {
  it('opens the game for White with no position', () => {
    const text = turnMessage('blind', facts({}))
    expect(text).toBe('The game begins.\n\nYou are White. It is your move.')
  })

  it('tells only what is new since the player was last told', () => {
    const moves = movesOf(['e4', 'e5', 'Nf3', 'Nc6'])
    const text = turnMessage('blind', facts({ moves, alreadyTold: 2 }))
    // White's own Nf3 is not repeated; Black's reply is the news.
    expect(text).toBe('Black played Nc6.\n\nYou are White. It is your move.')
    expect(text).not.toContain('/')
  })

  it('tells a player about a move the admin made for it', () => {
    const moves = movesOf(['e4', 'e5', 'Nf3', 'Nc6'])
    moves[2].source = 'admin'
    const text = turnMessage('blind', facts({ moves, alreadyTold: 2 }))
    expect(text).toContain('The organiser played Nf3 for you. Black played Nc6.')
  })

  it('gives the opening that was played before the players took over', () => {
    const moves = movesOf(['e4', 'e5'], 'opening')
    const text = turnMessage('blind', facts({ moves }))
    expect(text).toContain('The game starts with these moves already played: 1. e4 e5.')
  })

  it('gives a custom starting position once, at the start', () => {
    const fen = '8/8/4k3/8/8/4K3/4P3/8 w - - 0 1'
    expect(turnMessage('blind', facts({ fen, customStartFen: fen }))).toContain(`(FEN): ${fen}`)
  })
})

describe('turnMessage, the other levels', () => {
  const moves = movesOf(['e4', 'e5'])

  it('gives the move list but no board at the moves level', () => {
    const text = turnMessage('moves', facts({ moves }))
    expect(text).toContain('Moves so far: 1. e4 e5')
    expect(text).not.toContain('Position (FEN)')
  })

  it('adds the position at the board level', () => {
    const text = turnMessage('board', facts({ moves }))
    expect(text).toContain(`Position (FEN): ${moves[1].fenAfter}`)
    expect(text).toContain('8 r n b q k b n r 8')
    expect(text).not.toContain('Legal moves')
  })

  it('adds the legal moves at the top level', () => {
    expect(turnMessage('board+legal', facts({ moves }))).toContain('Legal moves: a3, a4')
  })

  it('says so when no move has been played', () => {
    expect(turnMessage('moves', facts({}))).toContain('No moves have been played yet.')
  })

  it('carries the admin’s notes', () => {
    const text = turnMessage('board', facts({ adminNotes: ['Play faster.'] }))
    expect(text).toContain('Note from the organiser: Play faster.')
  })
})

describe('retryMessage', () => {
  it('gives nothing away in blind mode', () => {
    const text = retryMessage('blind', { moveText: 'Ne5' })
    expect(text).toContain('Ne5 is not a legal move.')
    expect(text).not.toContain('position')
  })

  it('asks for the format again when no move was found', () => {
    expect(retryMessage('board', { moveText: '' })).toContain('could not find a move')
  })
})

describe('move numbers from a position that is not the start', () => {
  it('follow the position each move was played in', () => {
    // Black to move on move 17.
    const start = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 17'
    let fen = start
    const moves = playLine(start, ['Nf6', 'Nc3']).map((move, index) => {
      const record = {
        san: move.san,
        color: (index === 0 ? 'b' : 'w') as 'w' | 'b',
        fenBefore: fen
      }
      fen = move.fenAfter
      return record
    })
    expect(moveListText(moves)).toBe('17... Nf6 18. Nc3')
  })
})
