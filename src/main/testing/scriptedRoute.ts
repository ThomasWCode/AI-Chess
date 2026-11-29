// A stand-in model for end-to-end checks of the app, so the whole UI can be driven without
// calling a real model. Only used when the app is started with AI_CHESS_E2E=1, and only for a
// seat whose model id starts with `script:`.
//
//   script:Qh5|e4      answers "MOVE: Qh5", then "MOVE: e4", then the first legal move it is
//                      shown each turn (so seat it at the "board and legal moves" level)
//   script:fen=<placement>|e4   answers that when asked where the pieces are, and then as above
//   script:wait        says what it is thinking, and thinks until it is stopped

import type { LlmBackend, LlmReply, LlmSession } from '../players/types'

const PREFIX = 'script:'

export function isScripted(model: string | undefined): boolean {
  return process.env['AI_CHESS_E2E'] === '1' && Boolean(model?.startsWith(PREFIX))
}

function firstLegalMove(message: string): string {
  const listed = /Legal moves: ([^\n]+)/.exec(message)
  return listed ? listed[1].split(',')[0].trim() : ''
}

export function scriptedBackend(model: string, delayMs = 250): LlmBackend {
  const script = model
    .slice(PREFIX.length)
    .split('|')
    .filter((part) => part.length > 0)
  const board = script[0]?.startsWith('fen=') ? script.shift()!.slice('fen='.length) : ''
  const session: LlmSession = {
    send: (message, signal, onThinking) =>
      new Promise<LlmReply>((resolve, reject) => {
        if (script[0] === 'wait') {
          const pieces = ['The centre first', ', and then the knights.']
          pieces.forEach((piece, at) =>
            setTimeout(
              () => {
                if (!signal?.aborted) onThinking?.(piece)
              },
              100 * (at + 1)
            )
          )
        }
        const timer = setTimeout(() => {
          // Something said by the organiser is answered in words; anything else is a turn.
          const talk = /organiser|side conversation/i.test(message)
          if (!talk && script[0] === 'wait') return
          const move = talk ? '' : script.length ? script.shift()! : firstLegalMove(message)
          const asked = /as you remember it now, as FEN/.test(message)
          resolve({
            text: asked
              ? `FEN: ${board || 'I have lost it.'}`
              : talk
                ? 'A scripted reply to what you said.'
                : `MOVE: ${move}`,
            durationMs: delayMs,
            usage: { inputTokens: 120, outputTokens: 8 },
            costUsd: 0.0004
          })
        }, delayMs)
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            const error = new Error('The request was aborted')
            error.name = 'AbortError'
            reject(error)
          },
          { once: true }
        )
      }),
    fork: () => session
  }
  return { openSession: () => session }
}
