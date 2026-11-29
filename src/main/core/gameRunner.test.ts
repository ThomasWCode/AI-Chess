import { describe, expect, it } from 'vitest'
import { DEFAULT_MAX_PLIES, isRated, type GameConfig, type GameSnapshot } from '@shared/types'
import { GameRunner } from './gameRunner'
import { ProviderError, RateLimitError, type PlayerAnswer } from '../players/types'
import { RandomPlayer, seededRandom } from '../players/simple'
import { ScriptedPlayer, modelSeat } from '../testing/fakes'

function config(over: Partial<GameConfig> = {}): GameConfig {
  return {
    white: modelSeat({ model: 'white-model' }),
    black: modelSeat({ model: 'black-model' }),
    illegalPolicy: { mode: 'ask' },
    commentary: false,
    maxPlies: DEFAULT_MAX_PLIES,
    stepMode: false,
    ...over
  }
}

type Script = ConstructorParameters<typeof ScriptedPlayer>[1]

function game(
  white: Script,
  black: Script,
  over: Partial<GameConfig> = {},
  options: ConstructorParameters<typeof GameRunner>[2] = {}
): { runner: GameRunner; white: ScriptedPlayer; black: ScriptedPlayer } {
  const cfg = config(over)
  const w = new ScriptedPlayer(cfg.white, white)
  const b = new ScriptedPlayer(cfg.black, black)
  return { runner: new GameRunner(cfg, { w, b }, options), white: w, black: b }
}

/** Resolves with the first state that satisfies the test. */
function until(runner: GameRunner, test: (s: GameSnapshot) => boolean): Promise<GameSnapshot> {
  return new Promise((resolve) => {
    const now = runner.snapshot()
    if (test(now)) return resolve(now)
    const off = runner.onChange((snapshot) => {
      if (!test(snapshot)) return
      off()
      resolve(snapshot)
    })
  })
}

describe('a game played to its end', () => {
  it('records each move and ends at checkmate', async () => {
    const { runner } = game(['f3', 'g4'], ['e5', 'Qh4'])
    const end = await runner.run()
    expect(end.status).toBe('finished')
    expect(end.result).toBe('0-1')
    expect(end.termination).toBe('checkmate')
    expect(end.moves.map((m) => m.san)).toEqual(['f3', 'e5', 'g4', 'Qh4#'])
    expect(end.moves[3]).toMatchObject({
      ply: 4,
      color: 'b',
      uci: 'd8h4',
      legal: true,
      source: 'player'
    })
    expect(isRated(end)).toBe(true)
  })

  it('adds up what each side spent', async () => {
    const { runner } = game(['f3', 'g4'], ['e5', 'Qh4'])
    const end = await runner.run()
    expect(end.white.costUsd).toBeCloseTo(0.004)
    expect(end.white.thinkingMs).toBe(14)
  })

  it('starts from the opening moves it was given', async () => {
    const { runner, white } = game(['Nf3'], [], { openingMoves: ['e4', 'e5'], maxPlies: 3 })
    const end = await runner.run()
    expect(end.moves.map((m) => `${m.san}:${m.source}`)).toEqual([
      'e4:opening',
      'e5:opening',
      'Nf3:player'
    ])
    expect(white.turns[0].moves).toHaveLength(2)
    expect(end.termination).toBe('move-cap')
    expect(end.result).toBe('1/2-1/2')
  })

  it('draws a position that comes up three times', async () => {
    const shuffle = ['Nf3', 'Ng1', 'Nf3', 'Ng1']
    const { runner } = game([...shuffle], ['Nf6', 'Ng8', 'Nf6', 'Ng8'])
    const end = await runner.run()
    expect(end.termination).toBe('threefold-repetition')
    expect(end.moves).toHaveLength(8)
  })
})

describe('an illegal move with the admin deciding', () => {
  it('pauses and shows the move, with how the app reads it', async () => {
    const { runner } = game(['Ne5'], [])
    void runner.run()
    const paused = await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    expect(paused.pendingIllegal).toMatchObject({
      color: 'w',
      moveText: 'Ne5',
      reason: 'not-legal',
      attemptNumber: 1
    })
    // Two knights could be meant and neither can reach e5, so the app cannot tell.
    expect(paused.pendingIllegal?.reading).toBeUndefined()
    runner.abort()
  })

  it('asks again on retry, telling the player which move was refused', async () => {
    const { runner, white } = game(['Qh5', 'e4'], [], { maxPlies: 1 })
    void runner.run()
    await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    runner.decideIllegal({ action: 'retry' })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(white.turns[1].retry).toEqual({ moveText: 'Qh5' })
    expect(end.moves[0].san).toBe('e4')
    expect(end.moves[0].attempts).toMatchObject([{ moveText: 'Qh5', outcome: 'retried' }])
    expect(end.white.illegalAttempts).toBe(1)
    expect(isRated(end)).toBe(true)
  })

  it('keeps the thinking behind the answer, while it waits and afterwards', async () => {
    const { runner, white } = game(['Qh5', 'e4'], [], { maxPlies: 1 })
    const plain = white.requestMove.bind(white)
    white.requestMove = async (turn, signal) => ({
      ...(await plain(turn, signal)),
      reasoningSummary: 'The queen looks free to go.'
    })
    void runner.run()
    const paused = await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    expect(paused.pendingIllegal?.reasoningSummary).toBe('The queen looks free to go.')
    runner.decideIllegal({ action: 'retry' })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves[0].attempts[0].reasoningSummary).toBe('The queen looks free to go.')
  })

  it('plays the move anyway when told to, and stops counting the game', async () => {
    const { runner, black } = game(['Qh5'], ['e5'], { maxPlies: 2 })
    void runner.run()
    const paused = await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    expect(paused.pendingIllegal?.reading).toMatchObject({ from: 'd1', to: 'h5' })
    runner.decideIllegal({ action: 'play' })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves[0]).toMatchObject({
      san: 'Qd1-h5',
      uci: 'd1h5',
      legal: false,
      source: 'player'
    })
    expect(end.moves[0].attempts).toMatchObject([{ outcome: 'played-anyway' }])
    // The game carried on from the impossible position.
    expect(black.turns[0].fen.startsWith('rnbqkbnr/pppppppp/8/7Q/')).toBe(true)
    expect(end.flags.illegalPlayed).toBe(true)
    expect(isRated(end)).toBe(false)
  })

  it('lets the admin make the move by hand when the app cannot read it', async () => {
    const { runner } = game(['Ne5'], [], { maxPlies: 1 })
    void runner.run()
    await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    runner.decideIllegal({ action: 'play', move: { from: 'g1', to: 'e5' } })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves[0]).toMatchObject({ san: 'Ng1-e5', legal: false, source: 'admin' })
    expect(end.flags).toMatchObject({ illegalPlayed: true, adminAltered: true })
  })

  it('ends the game on forfeit and keeps the answers that led to it', async () => {
    const { runner } = game(['Qh5'], [])
    void runner.run()
    await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    runner.decideIllegal({ action: 'forfeit' })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end).toMatchObject({ result: '0-1', termination: 'illegal-move-forfeit' })
    expect(end.unplayedAttempts).toMatchObject({
      color: 'w',
      attempts: [{ moveText: 'Qh5', outcome: 'forfeited' }]
    })
    expect(isRated(end)).toBe(true)
  })

  it('treats a reply with no move in it as an illegal answer', async () => {
    const { runner } = game([''], [])
    void runner.run()
    const paused = await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    expect(paused.pendingIllegal).toMatchObject({ moveText: '', reason: 'no-move-found' })
    runner.abort()
  })

  it('ends the game when a king is taken after an illegal move stood', async () => {
    const { runner } = game(['d1e8'], [])
    void runner.run()
    await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    runner.decideIllegal({ action: 'play' })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end).toMatchObject({ result: '1-0', termination: 'king-captured' })
  })
})

describe('an illegal move with the automatic rule', () => {
  it('retries up to the limit and then forfeits', async () => {
    const { runner, white } = game(['Qh5', 'Qh5', 'Qh5'], [], {
      illegalPolicy: { mode: 'auto', retries: 2 }
    })
    const end = await runner.run()
    expect(white.turns).toHaveLength(3)
    expect(end).toMatchObject({ result: '0-1', termination: 'illegal-move-forfeit' })
    expect(end.unplayedAttempts?.attempts.map((a) => a.outcome)).toEqual([
      'retried',
      'retried',
      'forfeited'
    ])
  })

  it('carries on when a retry is legal', async () => {
    const { runner } = game(['Qh5', 'e4'], [], {
      illegalPolicy: { mode: 'auto', retries: 2 },
      maxPlies: 1
    })
    const end = await runner.run()
    expect(end.moves[0].san).toBe('e4')
    expect(end.moves[0].attempts).toHaveLength(1)
  })
})

describe('admin controls', () => {
  it('waits in step mode until a step is allowed', async () => {
    const { runner } = game(['e4'], ['e5'], { stepMode: true, maxPlies: 2 })
    void runner.run()
    const held = await until(runner, (s) => s.status === 'paused')
    expect(held.moves).toHaveLength(0)
    runner.step()
    const afterOne = await until(runner, (s) => s.status === 'paused' && s.moves.length === 1)
    expect(afterOne.moves[0].san).toBe('e4')
    runner.setStepMode(false)
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves).toHaveLength(2)
  })

  it('pauses before the next move and resumes', async () => {
    // White pauses the game from inside its own first move.
    const made = game(
      [
        () => {
          made.runner.pause()
          return 'e4'
        }
      ],
      ['e5'],
      { maxPlies: 2 }
    )
    const runner = made.runner
    void runner.run()
    const held = await until(runner, (s) => s.status === 'paused')
    expect(held.moves.map((m) => m.san)).toEqual(['e4'])
    expect(made.black.turns).toHaveLength(0)
    runner.resume()
    expect((await until(runner, (s) => s.status === 'finished')).moves).toHaveLength(2)
  })

  it('plays a forced move in place of the one being thought about', async () => {
    // White's script is empty, so its request hangs until it is cut short.
    const { runner, black } = game([], ['e5'], { maxPlies: 2 })
    void runner.run()
    await until(runner, (s) => s.thinking?.color === 'w')
    runner.forceMove({ from: 'd2', to: 'd4' })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves[0]).toMatchObject({ san: 'd4', source: 'admin', legal: true })
    expect(black.turns[0].moves[0].source).toBe('admin')
    expect(end.flags.adminAltered).toBe(true)
    expect(isRated(end)).toBe(false)
  })

  it('cancels a move being thought about, pauses, and asks again on resume', async () => {
    const { runner, white } = game([], [], { maxPlies: 1 })
    void runner.run()
    await until(runner, (s) => s.thinking?.color === 'w')
    runner.cancelThinking()
    await until(runner, (s) => s.status === 'paused')
    expect(white.turns).toHaveLength(1)
    runner.resume()
    await until(runner, (s) => s.thinking?.color === 'w')
    expect(white.turns).toHaveLength(2)
    runner.abort()
  })

  it('ends with the result the admin chooses', async () => {
    const { runner } = game([], [])
    void runner.run()
    await until(runner, (s) => s.thinking !== undefined)
    runner.adjudicate('1/2-1/2')
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end).toMatchObject({ result: '1/2-1/2', termination: 'admin-decision' })
    expect(isRated(end)).toBe(false)
  })

  it('stops with no result on abort', async () => {
    const { runner } = game([], [])
    const running = runner.run()
    await until(runner, (s) => s.thinking !== undefined)
    runner.abort()
    const end = await running
    expect(end).toMatchObject({ status: 'interrupted', termination: 'aborted' })
    expect(end.result).toBeUndefined()
  })

  it('changes the rule for illegal answers, and settles the one that is waiting by it', async () => {
    const { runner } = game(['Qh5', 'Qh6', 'e4'], [], { maxPlies: 1 })
    void runner.run()
    await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    runner.setIllegalPolicy({ mode: 'auto', retries: 2 })
    expect(runner.snapshot().illegalPolicy).toEqual({ mode: 'auto', retries: 2 })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves[0].san).toBe('e4')
    expect(end.moves[0].attempts).toHaveLength(2)
    expect(isRated(end)).toBe(true)
  })

  it('forfeits the answer that is waiting when the new rule allows no more', async () => {
    const { runner } = game(['Qh5'], [])
    void runner.run()
    await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    runner.setIllegalPolicy({ mode: 'auto', retries: 0 })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end).toMatchObject({ result: '0-1', termination: 'illegal-move-forfeit' })
  })

  it('asks the admin again once told to', async () => {
    const { runner } = game(['Qh5'], [], { illegalPolicy: { mode: 'auto', retries: 3 } })
    runner.setIllegalPolicy({ mode: 'ask' })
    void runner.run()
    const asking = await until(runner, (s) => s.status === 'awaiting-illegal-decision')
    expect(asking.pendingIllegal?.moveText).toBe('Qh5')
    runner.abort()
  })

  it('says when it will pause, and that can be called off', async () => {
    const { runner } = game([], [])
    void runner.run()
    await until(runner, (s) => s.thinking !== undefined)
    runner.pause()
    expect(runner.snapshot()).toMatchObject({ status: 'running', pausing: true })
    runner.resume()
    expect(runner.snapshot().pausing).toBeUndefined()
    runner.abort()
  })

  it('takes back the last move', async () => {
    const { runner, white } = game(['e4', 'd4'], [])
    void runner.run()
    await until(runner, (s) => s.thinking?.color === 'b')
    expect(runner.takeBack()).toEqual({ ok: true })
    await until(runner, (s) => s.moves.length === 1 && s.moves[0].san === 'd4')
    expect(white.turns).toHaveLength(2)
    expect(runner.snapshot().flags.adminAltered).toBe(true)
    runner.abort()
  })

  it('refuses to take back while a seat plays blind', async () => {
    const { runner } = game(['e4'], [], { white: modelSeat({ infoLevel: 'blind' }) })
    void runner.run()
    await until(runner, (s) => s.thinking?.color === 'b')
    expect(runner.takeBack()).toMatchObject({ ok: false })
    expect(runner.snapshot().moves).toHaveLength(1)
    runner.abort()
  })
})

describe('a spending cap', () => {
  // Every answer of the stand-in player costs $0.002.
  it('pauses the game once it is reached, says so, and goes on when it is raised', async () => {
    const { runner, white } = game(['e4', 'd4'], ['e5'], { budgetUsd: 0.004, maxPlies: 3 })
    void runner.run()
    const capped = await until(runner, (s) => s.capped === true)
    expect(capped).toMatchObject({
      status: 'paused',
      statusNote: 'The spending cap of $0.0040 was reached ($0.0040 spent). Raise it to carry on.'
    })
    expect(capped.moves).toHaveLength(2)
    expect(white.turns).toHaveLength(1)
    // Neither resuming nor a step gets round it, and nor does a cap that is still too low.
    runner.resume()
    runner.step()
    runner.setBudget(0.003)
    await new Promise((resolve) => setImmediate(resolve))
    expect(runner.snapshot().capped).toBe(true)
    expect(white.turns).toHaveLength(1)
    runner.setBudget(1)
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves).toHaveLength(3)
    expect(end).toMatchObject({ budgetUsd: 1, capped: undefined })
    expect(isRated(end)).toBe(true)
  })

  it('holds an answer that would be asked for again', async () => {
    const { runner, white } = game(['Qh5', 'e4'], [], {
      budgetUsd: 0.002,
      maxPlies: 1,
      illegalPolicy: { mode: 'auto', retries: 3 }
    })
    void runner.run()
    await until(runner, (s) => s.capped === true)
    expect(white.turns).toHaveLength(1)
    runner.setBudget(1)
    const end = await until(runner, (s) => s.status === 'finished')
    // The answer refused before the cap is still with the move.
    expect(end.moves[0]).toMatchObject({ san: 'e4', attempts: [{ moveText: 'Qh5' }] })
  })

  it('counts what is said to a model', async () => {
    const { runner, black } = game(['e4', 'd4'], ['e5'], { budgetUsd: 0.01, maxPlies: 4 })
    const seat = black as unknown as { chat: () => Promise<{ text: string; costUsd: number }> }
    seat.chat = async () => ({ text: 'Because.', costUsd: 0.02 })
    runner.pause()
    void runner.run()
    await until(runner, (s) => s.status === 'paused')
    await runner.chat('b', 'Why?', 'side')
    runner.resume()
    expect((await until(runner, (s) => s.capped === true)).moves).toHaveLength(0)
    runner.abort()
  })

  it('is met again after a usage limit has been waited out', async () => {
    let over: () => void = () => undefined
    const { runner, white } = game(
      [new RateLimitError('limit reached'), 'e4'],
      [],
      { budgetUsd: 0.01, maxPlies: 1 },
      { sleep: () => new Promise((resolve) => (over = resolve)) }
    )
    const seat = white as unknown as { chat: () => Promise<{ text: string; costUsd: number }> }
    seat.chat = async () => ({ text: 'Because.', costUsd: 0.02 })
    void runner.run()
    await until(runner, (s) => s.status === 'waiting-for-limit')
    await runner.chat('w', 'Why?', 'side')
    over()
    await until(runner, (s) => s.capped === true)
    expect(white.turns).toHaveLength(1)
    runner.setBudget(1)
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves[0].san).toBe('e4')
  })

  it('lets the admin move, take back and end the game while it waits', async () => {
    const { runner, black } = game(['e4'], ['e5'], { budgetUsd: 0.002 })
    const running = runner.run()
    await until(runner, (s) => s.capped === true)
    runner.forceMove({ from: 'd7', to: 'd5' })
    await until(runner, (s) => s.moves.length === 2)
    expect(runner.takeBack()).toEqual({ ok: true })
    expect(runner.snapshot().moves).toHaveLength(1)
    expect(black.turns).toHaveLength(0)
    runner.abort()
    expect(await running).toMatchObject({ status: 'interrupted', capped: undefined })
  })

  it('drops a turn it was held in when the admin moves instead', async () => {
    const { runner, white, black } = game(['Qh5', 'Qh6'], ['e5'], {
      budgetUsd: 0.002,
      illegalPolicy: { mode: 'auto', retries: 3 }
    })
    void runner.run()
    await until(runner, (s) => s.capped === true)
    runner.forceMove({ from: 'e2', to: 'e4' })
    runner.setBudget(1)
    const after = await until(runner, (s) => s.moves.length === 2)
    expect(after.moves.map((m) => `${m.san}:${m.source}`)).toEqual(['e4:admin', 'e5:player'])
    expect(white.turns).toHaveLength(1)
    expect(black.turns).toHaveLength(1)
    runner.abort()
  })
})

describe('asking where the pieces are', () => {
  it('is cut short with the game, whether or not the game is over', async () => {
    const blind = modelSeat({ infoLevel: 'blind' })
    const { runner, white } = game(['e4'], ['e5'], { white: blind, maxPlies: 2 })
    white.recall = (_request, signal) =>
      new Promise((_, reject) => {
        signal!.addEventListener('abort', () => reject(new Error('cut short')), { once: true })
      })
    await runner.run()
    const asked = runner.recall('w')
    runner.hangUp()
    await expect(asked).rejects.toThrow('cut short')
    expect(runner.snapshot().recalls).toBeUndefined()
  })

  it('keeps the answer with the game, counts its cost, and leaves the game counting', async () => {
    const blind = modelSeat({ infoLevel: 'blind' })
    const { runner, white } = game(['e4'], [], { white: blind })
    let answer: (text: string) => void = () => undefined
    const asked: string[] = []
    white.recall = (request) => {
      asked.push(request.fen)
      return new Promise((resolve) => {
        answer = (text) => resolve({ text, costUsd: 0.01 })
      })
    }
    void runner.run()
    await expect(runner.recall('w')).rejects.toThrow('not made a move')
    await until(runner, (s) => s.thinking?.color === 'b')
    const first = runner.recall('w')
    await expect(runner.recall('w')).rejects.toThrow('asked already')
    const before = runner.snapshot().fen
    // The game goes on while it answers; the answer is about the board it was asked of.
    runner.forceMove({ from: 'e7', to: 'e5' })
    await until(runner, (s) => s.moves.length === 2)
    answer('FEN: rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')
    expect(asked).toEqual([before])
    // It forgot that e4 was played: two squares.
    expect(await first).toMatchObject({ color: 'w', ply: 1, wrong: 2 })
    const now = runner.snapshot()
    expect(now.recalls).toHaveLength(1)
    expect(now.white.costUsd).toBeCloseTo(0.012)
    expect(now.flags.interfered).toBeUndefined()
    expect(now.chat).toEqual([])
    const second = runner.recall('w')
    answer('I have lost track.')
    expect((await second).wrong).toBeUndefined()
    runner.abort()
  })
})

describe('what a model says as it thinks', () => {
  it('is passed on with the move it is about, and nothing after it is cut short', async () => {
    const { runner, white } = game([], [], { openingMoves: ['e4', 'e5'] })
    let say: (text: string) => void = () => undefined
    white.requestMove = (_turn, signal, onThinking) =>
      new Promise<PlayerAnswer>((_, reject) => {
        say = onThinking!
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    const said: string[] = []
    runner.onThinking((piece) => said.push(`${piece.color} ${piece.ply}: ${piece.text}`))
    void runner.run()
    const thinking = await until(runner, (s) => s.thinking !== undefined)
    await new Promise((resolve) => setImmediate(resolve))
    say('The centre')
    expect(said).toEqual(['w 3: The centre'])
    runner.cancelThinking()
    say(' and more')
    expect(said).toHaveLength(1)
    expect(thinking.thinking?.since).toBeDefined()
    runner.abort()
  })
})

describe('slowing fast players down', () => {
  /** A hold the test ends by hand, or that ends when it is cut short. */
  function hold(): {
    sleep: (ms: number, signal: AbortSignal) => Promise<void>
    held: number[]
    release: () => void
  } {
    const held: number[] = []
    let let_go: () => void = () => undefined
    return {
      held,
      release: () => let_go(),
      sleep: (ms, signal) =>
        new Promise((resolve, reject) => {
          held.push(ms)
          let_go = resolve
          signal.addEventListener('abort', () => reject(new Error('cut short')), { once: true })
        })
    }
  }

  /** Whether a player has answered and its move is being held. */
  const isHeld =
    (player: ScriptedPlayer) =>
    (s: GameSnapshot): boolean =>
      s.status === 'running' && s.thinking === undefined && player.turns.length === 1

  it('holds a move that came back too soon, and does not count it as thinking', async () => {
    const pace = hold()
    const { runner, white } = game(['e4'], [], { maxPlies: 1, minMoveMs: 800 }, pace)
    void runner.run()
    const holding = await until(runner, isHeld(white))
    expect(holding.moves).toHaveLength(0)
    expect(holding.thinking).toBeUndefined()
    expect(holding.holding).toBe(true)
    expect(pace.held[0]).toBeGreaterThan(700)
    pace.release()
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves[0].san).toBe('e4')
    expect(end.holding).toBeUndefined()
    expect(end.white.thinkingMs).toBe(7)
  })

  it('does not hold a person, or a move that took long enough', async () => {
    const pace = hold()
    let clock = 0
    const { runner } = game(
      [
        () => {
          clock += 900
          return 'e4'
        }
      ],
      [],
      { maxPlies: 1, minMoveMs: 800 },
      { ...pace, now: () => clock }
    )
    const end = await runner.run()
    expect(end.moves).toHaveLength(1)
    expect(pace.held).toEqual([])
  })

  it('plays the move at once and pauses when waiting is stopped', async () => {
    const pace = hold()
    const { runner, white } = game(['e4'], [], { minMoveMs: 800 }, pace)
    void runner.run()
    await until(runner, isHeld(white))
    runner.cancelThinking()
    const paused = await until(runner, (s) => s.status === 'paused')
    expect(paused.moves.map((m) => m.san)).toEqual(['e4'])
    expect(white.turns).toHaveLength(1)
    runner.abort()
  })

  it('does not hold an illegal answer', async () => {
    const pace = hold()
    const { runner, white } = game(
      ['Qh5', 'e4'],
      [],
      { minMoveMs: 800, maxPlies: 1, illegalPolicy: { mode: 'auto', retries: 3 } },
      pace
    )
    void runner.run()
    await until(runner, (s) => s.holding === true)
    // Only the second answer, the legal one, is being held.
    expect(white.turns).toHaveLength(2)
    expect(pace.held).toHaveLength(1)
    runner.abort()
  })

  it('drops the move for one the admin makes, and still counts what it cost', async () => {
    const pace = hold()
    const { runner, white } = game(['e4'], [], { minMoveMs: 800, maxPlies: 1 }, pace)
    void runner.run()
    await until(runner, isHeld(white))
    runner.forceMove({ from: 'd2', to: 'd4' })
    const end = await until(runner, (s) => s.status === 'finished')
    expect(end.moves[0]).toMatchObject({ san: 'd4', source: 'admin' })
    expect(end.white.costUsd).toBeCloseTo(0.002)
  })

  it('ends with the game when it is stopped', async () => {
    const pace = hold()
    const { runner, white } = game(['e4'], [], { minMoveMs: 800 }, pace)
    const running = runner.run()
    await until(runner, isHeld(white))
    const ended = until(runner, (s) => s.status === 'interrupted')
    runner.abort()
    // The end as everyone is told of it has the cost of the move that was held.
    expect((await ended).white.costUsd).toBeCloseTo(0.002)
    expect(await running).toMatchObject({ status: 'interrupted', moves: [] })
  })
})

describe('when a route has trouble', () => {
  it('waits out a usage limit and asks again', async () => {
    const waits: number[] = []
    const { runner, white } = game(
      [new RateLimitError('limit reached', 90_000), new RateLimitError('limit reached'), 'e4'],
      [],
      { maxPlies: 1 },
      {
        sleep: async (ms) => {
          waits.push(ms)
        }
      }
    )
    const seen: string[] = []
    runner.onChange((s) => seen.push(s.status))
    const end = await runner.run()
    // The route's own figure first, then the default of five minutes doubling.
    expect(waits).toEqual([90_000, 600_000])
    expect(seen).toContain('waiting-for-limit')
    expect(white.turns).toHaveLength(3)
    expect(end.moves[0].san).toBe('e4')
  })

  it('stops the game with the reason on any other failure', async () => {
    const { runner } = game([new ProviderError('The key was refused.')], [])
    const end = await runner.run()
    expect(end).toMatchObject({ status: 'interrupted', termination: 'error' })
    expect(end.statusNote).toContain('The key was refused.')
    expect(isRated(end)).toBe(false)
  })
})

describe('edges found in review', () => {
  it('draws at once when the opening has already repeated a position three times', async () => {
    const opening = ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']
    const { runner, white } = game(['e4'], [], { openingMoves: opening })
    const end = await runner.run()
    expect(end).toMatchObject({ result: '1/2-1/2', termination: 'threefold-repetition' })
    expect(white.turns).toHaveLength(0)
  })

  it('throws away an answer that arrives after the game was stopped', async () => {
    // This player takes no notice of the signal and answers anyway.
    const stubborn = (): string => {
      made.runner.abort()
      return 'e4'
    }
    const made = game([stubborn], [])
    const end = await made.runner.run()
    expect(end.status).toBe('interrupted')
    expect(end.moves).toHaveLength(0)
  })

  it('plays the forced move, not a late answer to the request it replaced', async () => {
    const late = (): string => {
      made.runner.forceMove({ from: 'd2', to: 'd4' })
      return 'e4'
    }
    const made = game([late], [], { maxPlies: 1 })
    const end = await made.runner.run()
    expect(end.moves.map((m) => `${m.san}:${m.source}`)).toEqual(['d4:admin'])
  })
})

describe('repetition from a typed-in starting position', () => {
  it('counts the start even when its FEN names an en-passant square that cannot be used', async () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'
    const { runner } = game(['Nf3', 'Ng1', 'Nf3', 'Ng1'], ['Nf6', 'Ng8', 'Nf6', 'Ng8'], {
      startFen
    })
    const end = await runner.run()
    expect(end.termination).toBe('threefold-repetition')
    expect(end.moves).toHaveLength(8)
  })
})

describe('players that answer at once', () => {
  it('still leave room for the admin between moves', async () => {
    const cfg = config({ white: { route: 'random' }, black: { route: 'random' } })
    const runner = new GameRunner(cfg, {
      w: new RandomPlayer(cfg.white, seededRandom(1)),
      b: new RandomPlayer(cfg.black, seededRandom(2))
    })
    const running = runner.run()
    // One turn of the event loop: a click on Abort would arrive like this.
    await new Promise((resolve) => setImmediate(resolve))
    runner.abort()
    const end = await running
    expect(end.status).toBe('interrupted')
    expect(end.moves.length).toBeLessThan(10)
  })

  it('says in its state whether step mode is on', async () => {
    const { runner } = game([], [], { stepMode: true })
    void runner.run()
    await until(runner, (s) => s.status === 'paused')
    expect(runner.snapshot().stepMode).toBe(true)
    runner.setStepMode(false)
    expect(runner.snapshot().stepMode).toBe(false)
    runner.abort()
  })
})

describe('speaking into a game that is over', () => {
  it('is refused, and leaves the game counting for ratings', async () => {
    const { runner, white } = game(['f3', 'g4'], ['e5', 'Qh4'])
    // A player that can be talked to, so the refusal is about the game being over.
    Object.assign(white, { chat: async () => ({ text: 'Thank you.' }) })
    const end = await runner.run()
    expect(isRated(end)).toBe(true)
    await expect(runner.chat('w', 'Well played.', 'game')).rejects.toThrow('The game is over')
    // Said aside it is still welcome, and changes nothing about the game.
    await runner.chat('w', 'Well played.', 'side')
    expect(isRated(runner.snapshot())).toBe(true)
    expect(runner.snapshot().chat.map((entry) => entry.mode)).toEqual(['side', 'side'])
  })
})
