import { describe, expect, it } from 'vitest'
import { START_FEN } from '@shared/types'
import { forceMove } from './board'
import {
  isEngineSafe,
  isValidStartFen,
  legalDestinations,
  legalMoves,
  playLine,
  positionStatus,
  repetitionKey,
  tryMove
} from './rules'

describe('tryMove', () => {
  it('reads standard notation, long notation and squares', () => {
    for (const text of ['Nf3', 'Ng1-f3', 'Ng1f3', 'g1f3']) {
      expect(tryMove(START_FEN, text)?.uci, text).toBe('g1f3')
    }
  })

  it('gives the move back in standard notation with the position after it', () => {
    const move = tryMove(START_FEN, 'e2e4')!
    expect(move.san).toBe('e4')
    expect(move.fenAfter).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1')
  })

  it('reads castling written with zeros', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'
    expect(tryMove(fen, '0-0')?.san).toBe('O-O')
    expect(tryMove(fen, '0-0-0')?.san).toBe('O-O-O')
  })

  it('reads a promotion given as squares', () => {
    expect(tryMove('8/P7/8/8/8/8/8/k6K w - - 0 1', 'a7a8q')?.san).toBe('a8=Q+')
  })

  it('refuses a move the rules do not allow', () => {
    expect(tryMove(START_FEN, 'Ne5')).toBeNull()
    expect(tryMove(START_FEN, 'e2e5')).toBeNull()
    expect(tryMove(START_FEN, 'hello')).toBeNull()
    expect(tryMove(START_FEN, '')).toBeNull()
  })
})

describe('legalMoves and legalDestinations', () => {
  it('list the twenty opening moves', () => {
    expect(legalMoves(START_FEN)).toHaveLength(20)
    expect(legalDestinations(START_FEN)['g1'].sort()).toEqual(['f3', 'h3'])
  })
})

describe('positionStatus', () => {
  it('sees checkmate and who won', () => {
    const mated = playLine(START_FEN, ['f3', 'e5', 'g4', 'Qh4#']).pop()!.fenAfter
    expect(positionStatus(mated)).toEqual({ over: true, result: '0-1', termination: 'checkmate' })
  })

  it('sees stalemate', () => {
    expect(positionStatus('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).toEqual({
      over: true,
      result: '1/2-1/2',
      termination: 'stalemate'
    })
  })

  it('sees a draw by bare kings', () => {
    expect(positionStatus('8/8/4k3/8/8/4K3/8/8 w - - 0 1')).toMatchObject({
      termination: 'insufficient-material'
    })
  })

  it('ends the game when a king has been taken', () => {
    const taken = forceMove(START_FEN, { from: 'd1', to: 'e8' })!
    expect(positionStatus(taken)).toEqual({
      over: true,
      result: '1-0',
      termination: 'king-captured'
    })
  })

  it('says a normal position is not over', () => {
    expect(positionStatus(START_FEN)).toEqual({ over: false })
  })
})

describe('isEngineSafe', () => {
  it('accepts a normal position', () => {
    expect(isEngineSafe(START_FEN)).toBe(true)
  })

  it('refuses a position where the side that just moved left its king to be taken', () => {
    // White to move with Black's king already attacked by the queen.
    expect(isEngineSafe('4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1')).toBe(false)
  })

  it('refuses a board with a king missing', () => {
    expect(isEngineSafe(forceMove(START_FEN, { from: 'd1', to: 'e8' })!)).toBe(false)
  })
})

describe('isValidStartFen', () => {
  it('accepts a real position and refuses nonsense', () => {
    expect(isValidStartFen(START_FEN).ok).toBe(true)
    expect(isValidStartFen('not a fen').ok).toBe(false)
  })
})

describe('playLine', () => {
  it('plays moves in order and names the first that is not legal', () => {
    expect(playLine(START_FEN, ['e4', 'e5', 'Nf3'])).toHaveLength(3)
    expect(() => playLine(START_FEN, ['e4', 'e4'])).toThrow(/"e4" is not legal after 1 moves/)
  })
})

describe('repetitionKey', () => {
  it('ignores the move counters', () => {
    expect(repetitionKey('8/8/4k3/8/8/4K3/8/8 w - - 4 10')).toBe(
      repetitionKey('8/8/4k3/8/8/4K3/8/8 w - - 0 1')
    )
  })
})

describe('repetitionKey and en passant', () => {
  it('ignores an en-passant square that cannot be used', () => {
    // After 1. e4 no black pawn can take on e3, whatever the FEN says.
    const named = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'
    const plain = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    expect(repetitionKey(named)).toBe(repetitionKey(plain))
  })

  it('keeps one that can', () => {
    // After 1. e4 a6 2. e5 d5 the white pawn on e5 can take on d6.
    const usable = 'rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3'
    expect(repetitionKey(usable)).toContain(' d6')
  })
})
