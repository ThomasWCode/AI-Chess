import { describe, expect, it } from 'vitest'
import { DEFAULT_MAX_PLIES, START_FEN, isRated } from '@shared/types'
import { GameRunner } from './gameRunner'
import { toPgn } from './pgn'
import { gameFromPgn, splitPgn } from './pgnImport'
import { ScriptedPlayer, modelSeat } from '../testing/fakes'

const FOOLS_MATE = `[Event "Club night"]
[Site "?"]
[Date "2025.03.14"]
[Round "1"]
[White "Ada"]
[Black "Grace"]
[Result "0-1"]

1. f3 e5 2. g4 Qh4# 0-1
`

describe('gameFromPgn', () => {
  it('reads the players, the moves and the result', () => {
    const game = gameFromPgn(FOOLS_MATE)
    expect(game.white.label).toBe('Ada')
    expect(game.black.label).toBe('Grace')
    expect(game.moves.map((m) => m.san)).toEqual(['f3', 'e5', 'g4', 'Qh4#'])
    expect(game.moves[0]).toMatchObject({ ply: 1, color: 'w', uci: 'f2f3', fenBefore: START_FEN })
    expect(game).toMatchObject({
      status: 'finished',
      result: '0-1',
      termination: 'checkmate',
      startFen: START_FEN
    })
    expect(game.createdAt).toBe(Date.UTC(2025, 2, 14))
    expect(game.config.openingName).toBe('Club night')
  })

  it('marks a game brought in as one that does not count for ratings', () => {
    const game = gameFromPgn(FOOLS_MATE)
    expect(game.flags.imported).toBe(true)
    expect(isRated(game)).toBe(false)
  })

  it('does not say how a game ended when the board does not show it', () => {
    const game = gameFromPgn('[Result "1-0"]\n\n1. e4 e5 1-0')
    expect(game).toMatchObject({ result: '1-0', termination: 'unknown', status: 'finished' })
  })

  it('keeps a game with no result as unfinished', () => {
    const game = gameFromPgn('[Result "*"]\n\n1. e4 e5 *')
    expect(game.result).toBeUndefined()
    expect(game.status).toBe('interrupted')
  })

  it('reads a game that starts from another position', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 17'
    const game = gameFromPgn(`[SetUp "1"]\n[FEN "${fen}"]\n[Result "*"]\n\n17... Nf6 18. Nc3 *`)
    expect(game.startFen).toBe(fen)
    expect(game.config.startFen).toBe(fen)
    expect(game.moves.map((m) => m.san)).toEqual(['Nf6', 'Nc3'])
  })

  it('refuses text that is not a game', () => {
    expect(() => gameFromPgn('1. e4 e4 e4')).toThrow()
  })

  it('reads back a game this app wrote', async () => {
    const config = {
      white: modelSeat({ model: 'white-model' }),
      black: modelSeat({ model: 'black-model' }),
      illegalPolicy: { mode: 'auto' as const, retries: 0 },
      commentary: false,
      maxPlies: DEFAULT_MAX_PLIES,
      stepMode: false
    }
    const runner = new GameRunner(config, {
      w: new ScriptedPlayer(config.white, ['f3', 'g4']),
      b: new ScriptedPlayer(config.black, ['e5', 'Qh4'])
    })
    const played = await runner.run()
    const back = gameFromPgn(toPgn(played))
    expect(back.moves.map((m) => m.uci)).toEqual(played.moves.map((m) => m.uci))
    expect(back.result).toBe(played.result)
    expect(back.white.label).toBe(played.white.label)
  })
})

describe('splitPgn', () => {
  it('splits a file of several games', () => {
    expect(splitPgn(`${FOOLS_MATE}\n${FOOLS_MATE}`)).toHaveLength(2)
    expect(splitPgn(FOOLS_MATE.replace(/\n/g, '\r\n'))).toHaveLength(1)
  })

  it('finds nothing in an empty file', () => {
    expect(splitPgn('  \n ')).toEqual([])
  })
})
