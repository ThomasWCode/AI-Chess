import { describe, expect, it } from 'vitest'
import { saidForMove } from '@shared/display'
import type { TranscriptEntry } from '@shared/types'
import { START_FEN, type MoveRecord } from '@shared/types'
import { legalMoves, playLine } from '../core/rules'
import { LlmPlayer } from './llmPlayer'
import type { TurnRequest } from './types'
import { ScriptedBackend, modelSeat } from '../testing/fakes'

function turn(sans: string[], over: Partial<TurnRequest> = {}): TurnRequest {
  let fen = START_FEN
  const moves: MoveRecord[] = playLine(START_FEN, sans).map((move, index) => {
    const record: MoveRecord = {
      ply: index + 1,
      color: index % 2 === 0 ? 'w' : 'b',
      san: move.san,
      uci: move.uci,
      fenBefore: fen,
      fenAfter: move.fenAfter,
      legal: true,
      source: 'player',
      attempts: []
    }
    fen = move.fenAfter
    return record
  })
  return { color: sans.length % 2 === 0 ? 'w' : 'b', fen, moves, legal: legalMoves(fen), ...over }
}

const signal = new AbortController().signal

describe('a blind player', () => {
  it('keeps one conversation and is told only what is new', async () => {
    const backend = new ScriptedBackend(['MOVE: e4', 'MOVE: Nf3'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'blind' }), 'w', backend, {
      commentary: false
    })

    const first = await player.requestMove(turn([]), signal)
    expect(first.moveText).toBe('e4')
    await player.requestMove(turn(['e4', 'e5']), signal)

    expect(backend.sent.map((s) => s.session)).toEqual([1, 1])
    expect(backend.sent[0].persist).toBe(true)
    expect(backend.sent[0].message).toContain('The game begins.')
    expect(backend.sent[1].message).toBe('Black played e5.\n\nYou are White. It is your move.')
  })

  it('sends only the refusal on a retry, with no position in it', async () => {
    const backend = new ScriptedBackend(['MOVE: Qh5', 'MOVE: e4'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'blind' }), 'w', backend, {
      commentary: false
    })
    await player.requestMove(turn([]), signal)
    await player.requestMove(turn([], { retry: { moveText: 'Qh5' } }), signal)
    expect(backend.sent[1].session).toBe(1)
    expect(backend.sent[1].message).toContain('Qh5 is not a legal move.')
    expect(backend.sent[1].message).not.toContain('/')
  })

  it('tells the news again in full if the request never went', async () => {
    const backend = new ScriptedBackend([new Error('network down'), 'MOVE: e4'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'blind' }), 'w', backend, {
      commentary: false
    })
    await expect(player.requestMove(turn([]), signal)).rejects.toThrow('network down')
    await player.requestMove(turn([]), signal)
    expect(backend.sent[1].message).toContain('The game begins.')
  })
})

describe('a player shown the board', () => {
  it('asks a fresh question each move, with the whole position in it', async () => {
    const backend = new ScriptedBackend(['MOVE: e4', 'MOVE: Nf3'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'board' }), 'w', backend, {
      commentary: false
    })
    await player.requestMove(turn([]), signal)
    await player.requestMove(turn(['e4', 'e5']), signal)
    expect(backend.sent.map((s) => s.session)).toEqual([1, 2])
    expect(backend.sent[1].persist).toBe(false)
    expect(backend.sent[1].message).toContain('Moves so far: 1. e4 e5')
    expect(backend.sent[1].message).toContain('Position (FEN):')
  })

  it('restates the turn on a retry, since nothing is remembered', async () => {
    const backend = new ScriptedBackend(['MOVE: e4'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'moves' }), 'w', backend, {
      commentary: false
    })
    await player.requestMove(turn([], { retry: { moveText: 'Qh5' } }), signal)
    expect(backend.sent[0].message).toContain('No moves have been played yet.')
    expect(backend.sent[0].message).toContain('Qh5 is not a legal move in this position.')
  })

  it('passes on the reasoning line and what the call used', async () => {
    const backend = new ScriptedBackend(['WHY: Controls the centre.\nMOVE: e4'])
    const player = new LlmPlayer(modelSeat(), 'w', backend, { commentary: true })
    const answer = await player.requestMove(turn([]), signal)
    expect(answer).toMatchObject({
      moveText: 'e4',
      comment: 'Controls the centre.',
      costUsd: 0.001
    })
    expect(backend.sent[0].system).toContain('WHY:')
  })
})

describe('talking to a player', () => {
  it('runs a side chat on a copy of a blind player’s conversation', async () => {
    const backend = new ScriptedBackend([
      'MOVE: e4',
      'I chose it to control the centre.',
      'Yes.',
      'MOVE: Nf3'
    ])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'blind' }), 'w', backend, {
      commentary: false
    })
    await player.requestMove(turn([]), signal)

    const reply = await player.chat('Why e4?', 'side', turn(['e4']))
    expect(reply.text).toBe('I chose it to control the centre.')
    await player.chat('Sure?', 'side', turn(['e4']))
    await player.requestMove(turn(['e4', 'e5']), signal)

    // Session 2 is the copy; the game went on in session 1 and never saw the chat.
    expect(backend.sent.map((s) => s.session)).toEqual([1, 2, 2, 1])
    expect(backend.sent[1].forkedFrom).toBe(1)
    expect(backend.sent[3].message).toBe('Black played e5.\n\nYou are White. It is your move.')
  })

  it('tells the side chat what has been played since it last spoke', async () => {
    const backend = new ScriptedBackend(['a', 'b'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'board' }), 'w', backend, {
      commentary: false
    })
    await player.chat('Hello', 'side', turn(['e4']))
    await player.chat('And now?', 'side', turn(['e4', 'e5', 'Nf3']))
    expect(backend.sent[0].message).toContain('This is a side conversation')
    expect(backend.sent[0].message).toContain('Moves so far: 1. e4')
    expect(backend.sent[1].message).toContain(
      'These moves have been played since you were last told the position: 1... e5 2. Nf3'
    )
  })

  it('speaks into a blind player’s own game when asked to', async () => {
    const backend = new ScriptedBackend(['MOVE: e4', 'Understood.'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'blind' }), 'w', backend, {
      commentary: false
    })
    await player.requestMove(turn([]), signal)
    const reply = await player.chat('Play faster.', 'game', turn(['e4']))
    expect(reply.text).toBe('Understood.')
    expect(backend.sent[1].session).toBe(1)
    expect(backend.sent[1].message).toContain('not a request for a move')
  })

  it('queues an in-game note for a player with no conversation, and shows it every turn', async () => {
    const backend = new ScriptedBackend(['MOVE: e4'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'board' }), 'w', backend, {
      commentary: false
    })
    const reply = await player.chat('Play faster.', 'game', turn([]))
    expect(reply.queued).toBe(true)
    await player.requestMove(turn([]), signal)
    expect(backend.sent[0].message).toContain('Note from the organiser: Play faster.')
  })

  it('asks a blind player where the pieces are on a fresh copy each time', async () => {
    const backend = new ScriptedBackend(['MOVE: e4', 'FEN: one', 'FEN: two', 'MOVE: Nf3'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'blind' }), 'w', backend, {
      commentary: false
    })
    await expect(player.recall(turn([]))).rejects.toThrow('no memory')
    await player.requestMove(turn([]), signal)
    expect((await player.recall(turn(['e4', 'e5']))).text).toBe('FEN: one')
    expect((await player.recall(turn(['e4', 'e5']))).text).toBe('FEN: two')
    const [move, first, second] = backend.sent
    // Two copies, neither of them the game's own conversation.
    expect(new Set([move.session, first.session, second.session]).size).toBe(3)
    expect(first.message).toContain('since you were last told the position: 1. e4 e5')
    expect(first.message).not.toMatch(/Position \(FEN\)|rnbqkbnr/)
    // The game carries on from where it was.
    await player.requestMove(turn(['e4', 'e5']), signal)
    expect(backend.sent[3].session).toBe(move.session)
  })

  it('does not ask a player that is shown the board', async () => {
    const backend = new ScriptedBackend(['MOVE: e4'])
    const player = new LlmPlayer(modelSeat(), 'w', backend, { commentary: false })
    await player.requestMove(turn([]), signal)
    await expect(player.recall(turn(['e4']))).rejects.toThrow('no memory')
  })

  it('keeps a transcript of everything said', async () => {
    const backend = new ScriptedBackend(['MOVE: e4'])
    const player = new LlmPlayer(modelSeat(), 'w', backend, { commentary: false }, () => 1000)
    await player.requestMove(turn([]), signal)
    // It starts with the instructions the model was really given.
    expect(player.transcript().map((t) => `${t.from}:${t.kind}`)).toEqual([
      'app:system',
      'app:turn',
      'model:reply'
    ])
    expect(player.transcript()[0].text).toContain('You are playing a game of chess as White.')
  })

  it('says which move each line belongs to, a turn asked again included', async () => {
    const backend = new ScriptedBackend(['MOVE: Qh5', 'MOVE: e4', 'MOVE: d4', 'Because.'])
    const player = new LlmPlayer(modelSeat(), 'w', backend, { commentary: false })
    await player.requestMove(turn([]), signal)
    await player.requestMove({ ...turn([]), retry: { moveText: 'Qh5' } }, signal)
    await player.requestMove(turn(['e4', 'e5']), signal)
    await player.chat('Why?', 'side', turn(['e4', 'e5']))
    expect(player.transcript().map((t) => `${t.kind}:${t.ply}`)).toEqual([
      'system:0',
      'turn:0',
      'reply:0',
      'retry:0',
      'reply:0',
      'turn:2',
      'reply:2',
      'side-chat:2',
      'side-chat:2'
    ])
    expect(saidForMove(player.transcript(), 1).map((t) => t.kind)).toEqual([
      'turn',
      'reply',
      'retry',
      'reply'
    ])
    expect(saidForMove(player.transcript(), 3).map((t) => t.text)).toContain('MOVE: d4')
  })

  it('tells a move that was asked for twice from its last asking', () => {
    const entry = (kind: 'turn' | 'reply', text: string): TranscriptEntry => ({
      at: 0,
      from: kind === 'turn' ? 'app' : 'model',
      kind,
      text,
      ply: 0
    })
    // Stopped before it answered, and asked again.
    const said = saidForMove(
      [entry('turn', 'first'), entry('turn', 'again'), entry('reply', 'e4')],
      1
    )
    expect(said.map((t) => t.text)).toEqual(['again', 'e4'])
    // Lines kept before move numbers were belong to no move.
    expect(saidForMove([{ at: 0, from: 'app', kind: 'turn', text: 'old' }], 1)).toEqual([])
  })
})

describe('one thing at a time in a blind player’s conversation', () => {
  it('holds a move request until an in-game chat has finished', async () => {
    const order: string[] = []
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const backend = {
      openSession: () => {
        const session = {
          send: async (message: string) => {
            const what = message.includes('organiser') ? 'chat' : 'move'
            order.push(`${what} sent`)
            if (what === 'chat') await held
            order.push(`${what} answered`)
            return { text: what === 'chat' ? 'Understood.' : 'MOVE: e4', durationMs: 1 }
          },
          fork: () => session
        }
        return session
      }
    }
    const player = new LlmPlayer(modelSeat({ infoLevel: 'blind' }), 'w', backend, {
      commentary: false
    })
    await player.requestMove(turn([]), signal)
    order.length = 0

    const chat = player.chat('Play faster.', 'game', turn(['e4']))
    const move = player.requestMove(turn(['e4', 'e5']), signal)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(order).toEqual(['chat sent'])
    release()
    await Promise.all([chat, move])
    expect(order).toEqual(['chat sent', 'chat answered', 'move sent', 'move answered'])
  })
})

describe('a side chat begun after the opponent has moved', () => {
  it('tells a blind player’s copy the move it has not been told yet', async () => {
    const backend = new ScriptedBackend(['MOVE: e4', 'It challenges the centre.'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'blind' }), 'w', backend, {
      commentary: false
    })
    await player.requestMove(turn([]), signal)
    // Black has replied e5, but White's conversation has not been told: it is not its turn yet.
    await player.chat('What do you make of the reply?', 'side', turn(['e4', 'e5']))
    expect(backend.sent[1].forkedFrom).toBe(1)
    expect(backend.sent[1].message).toContain(
      'These moves have been played since you were last told the position: 1. e4 e5'
    )
  })
})

describe('what a side chat has really been told', () => {
  it('starts again from the top if its first message never went', async () => {
    const backend = new ScriptedBackend([new Error('network down'), 'Fine.'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'board' }), 'w', backend, {
      commentary: false
    })
    await expect(player.chat('Hello', 'side', turn(['e4']))).rejects.toThrow('network down')
    await player.chat('Hello again', 'side', turn(['e4', 'e5']))
    expect(backend.sent[1].message).toContain('This is a side conversation')
    expect(backend.sent[1].message).toContain('Moves so far: 1. e4 e5')
  })

  it('tells the news again if a later message never went', async () => {
    const backend = new ScriptedBackend(['Hi.', new Error('network down'), 'Fine.'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'board' }), 'w', backend, {
      commentary: false
    })
    await player.chat('Hello', 'side', turn(['e4']))
    await expect(player.chat('And now?', 'side', turn(['e4', 'e5']))).rejects.toThrow()
    await player.chat('And now?', 'side', turn(['e4', 'e5']))
    expect(backend.sent[2].message).toContain('since you were last told the position: 1... e5')
  })

  it('gives the game as it stands after a move it knew about is taken back', async () => {
    const backend = new ScriptedBackend(['Hi.', 'I see.'])
    const player = new LlmPlayer(modelSeat({ infoLevel: 'board' }), 'w', backend, {
      commentary: false
    })
    await player.chat('Hello', 'side', turn(['e4']))
    // 1. e4 was taken back and 1. d4 played instead: the same number of moves, a different game.
    await player.chat('What now?', 'side', turn(['d4']))
    expect(backend.sent[1].message).toContain('Moves have been taken back')
    expect(backend.sent[1].message).toContain('Moves so far: 1. d4')
    expect(backend.sent[1].message).toContain('Position (FEN):')
  })
})
