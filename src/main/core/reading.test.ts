import { describe, expect, it } from 'vitest'
import { START_FEN } from '@shared/types'
import { findMove, readAsSquares } from './reading'

describe('findMove', () => {
  it('reads the MOVE line', () => {
    expect(findMove('MOVE: Nf3').moveText).toBe('Nf3')
    expect(findMove('move: e4').moveText).toBe('e4')
    expect(findMove('MOVE: **Qxd5+**').moveText).toBe('Qxd5+')
    expect(findMove('MOVE: 12. Rae1').moveText).toBe('Rae1')
    expect(findMove('MOVE: 12... Rae8.').moveText).toBe('Rae8')
  })

  it('takes the last MOVE line when a reply has several', () => {
    expect(findMove('I considered MOVE: e4 but\nMOVE: d4').moveText).toBe('d4')
  })

  it('reads the reasoning line alongside', () => {
    const found = findMove('WHY: It develops a piece and attacks e5.\nMOVE: Nf3')
    expect(found).toEqual({ moveText: 'Nf3', comment: 'It develops a piece and attacks e5.' })
  })

  it('reads a reply that is only a move', () => {
    expect(findMove('e4').moveText).toBe('e4')
    expect(findMove('1. e4').moveText).toBe('e4')
    expect(findMove(' O-O ').moveText).toBe('O-O')
    expect(findMove('`g1f3`').moveText).toBe('g1f3')
  })

  it('reads a JSON reply', () => {
    expect(findMove('{"move": "exd5", "why": "wins a pawn"}')).toEqual({
      moveText: 'exd5',
      comment: 'wins a pawn'
    })
  })

  it('picks the last move out of a sentence', () => {
    expect(findMove('After Nf6 I will play Bc4.').moveText).toBe('Bc4')
    expect(findMove('I castle: O-O-O!').moveText).toBe('O-O-O')
  })

  it('finds nothing in a reply with no move', () => {
    expect(findMove('I am not sure what to do here.').moveText).toBe('')
    expect(findMove('').moveText).toBe('')
  })
})

describe('readAsSquares', () => {
  it('reads squares given outright', () => {
    expect(readAsSquares(START_FEN, 'e2e5')).toEqual({ from: 'e2', to: 'e5', promotion: undefined })
    expect(readAsSquares(START_FEN, 'Ng1-e5')).toEqual({ from: 'g1', to: 'e5' })
  })

  it('finds the only piece of that kind', () => {
    expect(readAsSquares(START_FEN, 'Qh5')).toEqual({ from: 'd1', to: 'h5', promotion: undefined })
    expect(readAsSquares(START_FEN, 'Ke2')).toEqual({ from: 'e1', to: 'e2', promotion: undefined })
  })

  it('uses a file or rank hint to choose between two', () => {
    expect(readAsSquares(START_FEN, 'Nge5')).toEqual({ from: 'g1', to: 'e5', promotion: undefined })
  })

  it('prefers the piece that could make the move on an empty board', () => {
    // Only the g1 knight is a knight move away from f3; a bishop is in no doubt here either.
    const blocked = 'rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 1'
    expect(readAsSquares(blocked, 'Nf3')).toEqual({ from: 'g1', to: 'f3', promotion: undefined })
  })

  it('cannot tell when two pieces fit equally', () => {
    // Both rooks could reach d1 along the rank on an empty board.
    expect(readAsSquares(START_FEN, 'Rd1')).toBeNull()
  })

  it('reads a pawn move by its file', () => {
    expect(readAsSquares(START_FEN, 'e5')).toEqual({ from: 'e2', to: 'e5', promotion: undefined })
    expect(readAsSquares(START_FEN, 'exd3')).toEqual({ from: 'e2', to: 'd3', promotion: undefined })
  })

  it('reads castling when the king is at home', () => {
    expect(readAsSquares(START_FEN, 'O-O')).toEqual({ from: 'e1', to: 'g1' })
    expect(readAsSquares(START_FEN, '0-0-0')).toEqual({ from: 'e1', to: 'c1' })
  })

  it('reads for the side to move', () => {
    const blackToMove = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    expect(readAsSquares(blackToMove, 'Qh4')).toEqual({
      from: 'd8',
      to: 'h4',
      promotion: undefined
    })
  })

  it('gives up on a move with no such piece or no meaning', () => {
    expect(readAsSquares('8/8/8/8/8/8/8/k6K w - - 0 1', 'Qd4')).toBeNull()
    expect(readAsSquares(START_FEN, 'e4e5')).toBeNull()
    expect(readAsSquares(START_FEN, 'banana')).toBeNull()
  })
})

describe('findMove with wrappers and punctuation together', () => {
  it('strips closing Markdown or quotes that are followed by a full stop', () => {
    expect(findMove('MOVE: **Nf3**.').moveText).toBe('Nf3')
    expect(findMove('MOVE: "Nf3".').moveText).toBe('Nf3')
    expect(findMove('MOVE: `e8=Q`!').moveText).toBe('e8=Q')
    expect(findMove('MOVE: **12. Rae1**.').moveText).toBe('Rae1')
  })

  it('keeps check and mate marks', () => {
    expect(findMove('MOVE: **Qh4#**.').moveText).toBe('Qh4#')
    expect(findMove('MOVE: Bb5+!').moveText).toBe('Bb5+')
  })
})
