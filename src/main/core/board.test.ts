import { describe, expect, it } from 'vitest'
import { START_FEN } from '@shared/types'
import { diagram, forceMove, formatFen, kingsPresent, longNotation, parseFen } from './board'

describe('parseFen and formatFen', () => {
  it('round-trip a position', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'
    expect(formatFen(parseFen(fen))).toBe(fen)
  })

  it('refuse a board that is not 64 squares', () => {
    expect(() => parseFen('8/8/8 w - - 0 1')).toThrow()
  })
})

describe('forceMove', () => {
  it('moves a piece the rules would not let move', () => {
    // A knight from g1 to e5 is not a knight move.
    const after = forceMove(START_FEN, { from: 'g1', to: 'e5' })
    expect(after).toBe('rnbqkbnr/pppppppp/8/4N3/8/8/PPPPPPPP/RNBQKB1R b KQkq - 1 1')
  })

  it('captures whatever stands on the target, even a king', () => {
    const after = forceMove(START_FEN, { from: 'd1', to: 'e8' })!
    expect(kingsPresent(after)).toEqual({ w: true, b: false })
  })

  it('takes the rook along when a king castles illegally', () => {
    // Castling through the bishop and knight still on f1 and g1.
    const after = forceMove(START_FEN, { from: 'e1', to: 'g1' })!
    expect(after.split(' ')[0].split('/')[7]).toBe('RNBQ1RK1')
    expect(after.split(' ')[2]).toBe('kq')
  })

  it('promotes a pawn that reaches the last rank, to a queen unless told otherwise', () => {
    const fen = '8/P7/8/8/8/8/8/k6K w - - 0 1'
    expect(forceMove(fen, { from: 'a7', to: 'a8' })!.startsWith('Q7/')).toBe(true)
    expect(forceMove(fen, { from: 'a7', to: 'a8', promotion: 'n' })!.startsWith('N7/')).toBe(true)
  })

  it('counts the move: turn passes, the move number rises after Black', () => {
    const afterWhite = forceMove(START_FEN, { from: 'e2', to: 'e5' })!
    expect(afterWhite.split(' ').slice(1)).toEqual(['b', 'KQkq', '-', '0', '1'])
    const afterBlack = forceMove(afterWhite, { from: 'g8', to: 'g4' })!
    expect(afterBlack.split(' ').slice(1)).toEqual(['w', 'KQkq', '-', '1', '2'])
  })

  it('returns null when there is nothing on the square', () => {
    expect(forceMove(START_FEN, { from: 'e4', to: 'e5' })).toBeNull()
  })
})

describe('longNotation', () => {
  it('names the piece and both squares', () => {
    expect(longNotation(START_FEN, { from: 'g1', to: 'e5' })).toBe('Ng1-e5')
    expect(longNotation(START_FEN, { from: 'e2', to: 'e5' })).toBe('e2-e5')
    expect(
      longNotation('8/P7/8/8/8/8/8/k6K w - - 0 1', { from: 'a7', to: 'a8', promotion: 'r' })
    ).toBe('a7-a8=R')
  })
})

describe('diagram', () => {
  it('draws the board with rank and file labels', () => {
    const lines = diagram(START_FEN).split('\n')
    expect(lines[0]).toBe('  a b c d e f g h')
    expect(lines[1]).toBe('8 r n b q k b n r 8')
    expect(lines[4]).toBe('5 . . . . . . . . 5')
    expect(lines[8]).toBe('1 R N B Q K B N R 1')
  })
})
