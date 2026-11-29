import { describe, expect, it } from 'vitest'
import { START_FEN, type Color } from '@shared/types'
import { whyWords } from '@shared/display'
import { playLine, tryMove, turnOf } from '../core/rules'
import type { PositionEval } from './judge'
import { reasonFor, walk, type Reason } from './reason'
import { parseLine } from './uci'

/** The reason for a move, from the position before it and the two lines the engine gave. */
function reason(
  fenBefore: string,
  uci: string,
  answer: string[],
  better: string[],
  over: { before?: Partial<PositionEval>; after?: Partial<PositionEval>; drew?: boolean } = {}
): Reason {
  const color: Color = turnOf(fenBefore)
  return reasonFor(
    { color, uci, fenBefore, fenAfter: tryMove(fenBefore, uci)!.fenAfter },
    { win: 60, cp: 100, depth: 10, line: better, ...over.before },
    { win: 20, cp: -300, depth: 10, line: answer, ...over.after },
    over.drew
  )
}

const after = (sans: string[]): string => playLine(START_FEN, sans)[sans.length - 1].fenAfter

describe('reading a line of play', () => {
  it('takes the moves after pv, and nothing when there are none', () => {
    expect(parseLine('info depth 18 score cp 34 nodes 10 pv e2e4 e7e5 a7a8q')).toEqual([
      'e2e4',
      'e7e5',
      'a7a8q'
    ])
    expect(parseLine('info depth 18 score cp 34')).toBeUndefined()
    expect(parseLine('bestmove e2e4')).toBeUndefined()
  })

  it('plays it as far as the rules allow, with what each move took', () => {
    const line = walk(after(['e4', 'd5']), ['e4d5', 'd8d5', 'a1a8'], 8)
    expect(line.map((m) => m.san)).toEqual(['exd5', 'Qxd5'])
    expect(line[0].took).toEqual({ piece: 'p', square: 'd5' })
  })

  it('finds the pawn taken in passing where it stands', () => {
    const line = walk(after(['e4', 'a6', 'e5', 'd5']), ['e5d6'], 8)
    expect(line[0].took).toEqual({ piece: 'p', square: 'd5' })
  })
})

describe('why a move was marked down', () => {
  it('says that it allows mate', () => {
    const { why, line } = reason(after(['f3', 'e5']), 'g2g4', ['d8h4'], ['e2e4', 'b8c6'], {
      after: { mate: -1, cp: undefined, win: 0 }
    })
    expect(why).toEqual({ kind: 'allows-mate', moves: 1 })
    expect(line).toEqual(['Qh4#'])
  })

  it('says that it missed mate', () => {
    const { why, bestLine } = reason(
      '6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1',
      'a1a2',
      ['g7g6', 'e1e2'],
      ['a1a8'],
      { before: { mate: 1, cp: undefined, win: 100 }, after: { cp: 500, win: 86 } }
    )
    expect(why).toEqual({ kind: 'missed-mate', moves: 1 })
    expect(bestLine).toEqual(['Ra8#'])
  })

  it('says that the piece that moved can be taken for nothing', () => {
    const { why } = reason(
      after(['Nf3', 'd6']),
      'f3e5',
      ['d6e5', 'e2e3', 'g8f6'],
      ['d2d4', 'g8f6', 'b1c3']
    )
    expect(why).toEqual({ kind: 'hangs-moved', piece: 'n', square: 'e5', won: [] })
  })

  it('says what it got for the piece that moved', () => {
    const { why } = reason(
      after(['e4', 'e5', 'Nf3', 'Nc6']),
      'f3e5',
      ['c6e5', 'd2d3', 'g8f6'],
      ['f1b5', 'g8f6', 'e1g1']
    )
    expect(why).toEqual({ kind: 'hangs-moved', piece: 'n', square: 'e5', won: ['p'] })
  })

  it('blames what is lost after an even exchange, not the piece exchanged', () => {
    // The rooks go off, and then the knight on f1 falls.
    const { why } = reason(
      'r3q2k/8/8/8/2b5/8/3Q4/R4N1K w - - 0 1',
      'a1a2',
      ['a8a2', 'd2a2', 'c4f1', 'h1h2', 'h8h7'],
      ['a1a8', 'e8a8', 'd2d4', 'h8h7', 'd4c4']
    )
    expect(why).toMatchObject({ kind: 'loses', lost: ['n'], won: [] })
  })

  it('says that it leaves another piece to be taken', () => {
    const { why } = reason(
      '2r3k1/5ppp/8/8/2B5/8/5PPP/6K1 w - - 0 1',
      'h2h3',
      ['c8c4', 'g1h2', 'g8f8'],
      ['c4b3', 'g8f8', 'b3a4']
    )
    expect(why).toEqual({ kind: 'hangs', piece: 'b', square: 'c4' })
  })

  it('says what it loses, and for what, when it is neither of those', () => {
    const { why } = reason(
      '6k1/5ppp/8/8/1b6/8/3RKPPP/8 w - - 0 1',
      'h2h3',
      ['b4d2', 'e2d2', 'g8f8', 'd2e3'],
      ['d2d4', 'b4a3', 'd4a4']
    )
    expect(why).toEqual({ kind: 'loses', lost: ['r'], won: ['b'], moves: 1 })
  })

  it('says that it lets a pawn promote', () => {
    const { why } = reason(
      '6k1/8/8/8/8/8/p4PPP/6K1 w - - 0 1',
      'h2h3',
      ['a2a1q', 'g1h2', 'g8f7'],
      []
    )
    expect(why).toEqual({ kind: 'loses', lost: [], won: [], promotes: 'q', moves: 1 })
  })

  it('says that it missed winning something', () => {
    const { why } = reason(
      '8/5ppk/8/3r4/8/2N5/5PPP/6K1 w - - 0 1',
      'h2h3',
      ['d5c5', 'g1h2', 'h7g6'],
      ['c3d5', 'h7g6', 'g1f1']
    )
    expect(why).toEqual({ kind: 'missed-win', won: ['r'], lost: [] })
  })

  it('says that it drew a game it was ahead in, before anything else', () => {
    expect(
      reason(START_FEN, 'g1f3', [], ['e2e4'], {
        drew: true,
        before: { mate: 2 },
        after: { win: 50, cp: 0, line: undefined }
      }).why
    ).toEqual({ kind: 'draws', how: 'repetition' })
    expect(
      reason('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'f1f7', [], ['f1f8'], {
        before: { mate: 1 },
        after: { win: 50, cp: 0, line: undefined }
      }).why
    ).toEqual({ kind: 'draws', how: 'stalemate' })
  })

  it('tells the mate when material is lost as well', () => {
    const { why } = reason(
      after(['Nf3', 'd6']),
      'f3e5',
      ['d6e5', 'e2e3', 'g8f6'],
      ['d2d4', 'g8f6'],
      { after: { mate: -5, cp: undefined, win: 0 } }
    )
    expect(why).toEqual({ kind: 'allows-mate', moves: 5 })
  })

  it('does not tell an even exchange as a loss', () => {
    const { why } = reason(
      after(['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'a6']),
      'a2a3',
      ['e5d4', 'f3d4', 'c6d4', 'd1d4', 'g8f6', 'b1c3'],
      ['d4d5', 'c6e7', 'f3e5']
    )
    // A pawn and a knight each: level, so nothing is lost.
    expect(why).toEqual({ kind: 'position', material: 'none' })
  })

  it('does not count along a line that stops in the middle of an exchange', () => {
    const fen = after(['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'a6'])
    expect(reason(fen, 'a2a3', ['e5d4', 'f3d4'], ['d4d5', 'c6e7']).why).toEqual({
      kind: 'position',
      material: 'unsettled'
    })
    // Counted at the last settled point before the exchange, which is level.
    expect(
      reason(fen, 'a2a3', ['g8f6', 'b1c3', 'h7h6', 'e1e2', 'e5d4', 'f3d4'], ['d4d5', 'c6e7']).why
    ).toEqual({ kind: 'position', material: 'none' })
  })

  it('claims no loss that the exchange after it wins back', () => {
    // The bishop falls, and then White's rook takes one on d8 as the line runs out.
    const { why } = reason(
      '2rr2k1/5pp1/8/8/2B5/8/5PPP/3R2K1 w - - 0 1',
      'h2h3',
      ['c8c4', 'g1h2', 'g8h7', 'd1d8'],
      ['d1d8', 'c8d8', 'g2g3', 'g8f8']
    )
    expect(why).toEqual({ kind: 'position', material: 'unsettled' })
  })

  it('does not blame the move for what its best alternative loses too', () => {
    const { why } = reason(
      '2r3k1/5ppp/8/8/2B5/8/5PPP/6K1 w - - 0 1',
      'h2h3',
      ['c8c4', 'g1h2', 'g8f8'],
      ['g2g3', 'c8c4', 'g1g2', 'g8f8']
    )
    expect(why).toEqual({ kind: 'position', material: 'anyway' })
  })

  it('reads the same for Black', () => {
    const { why } = reason(
      after(['e4', 'e5', 'Nf3']),
      'd8g5',
      ['f3g5', 'g8f6', 'd2d3'],
      ['b8c6', 'f1b5', 'a7a6'],
      { after: { cp: 900, win: 96 } }
    )
    expect(why).toEqual({ kind: 'hangs-moved', piece: 'q', square: 'g5', won: [] })
  })

  it('is put into words from the stored reason alone', () => {
    const { why, line, bestLine } = reason(
      after(['Nf3', 'd6']),
      'f3e5',
      ['d6e5', 'e2e3', 'g8f6'],
      ['d2d4', 'g8f6', 'b1c3']
    )
    expect(whyWords({ win: 20, why, line, bestLine })).toBe(
      'The knight it moved to e5 can be taken for nothing: dxe5 e3 Nf6.'
    )
    expect(
      whyWords({
        win: 20,
        why: { kind: 'loses', lost: ['r', 'p', 'p'], won: ['b'], moves: 4 },
        line: ['Bxd2']
      })
    ).toBe('It loses a rook and two pawns for a bishop in four moves: Bxd2.')
    expect(
      whyWords({ win: 20, why: { kind: 'position', material: 'none' }, line: ['Nd5', 'c6'] })
    ).toBe("No material is lost in the engine's line: Nd5 c6. It is the position that is worse.")
    expect(whyWords({ win: 20 })).toBeUndefined()
    expect(whyWords(undefined)).toBeUndefined()
  })
})
