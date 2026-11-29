import { describe, expect, it } from 'vitest'
import type { SeriesState } from '@shared/series'
import type { GameSnapshot } from '@shared/types'
import {
  Attention,
  gameWants,
  seriesProgress,
  seriesWants,
  type Desk,
  type Want
} from './attention'

const snapshot = (over: Partial<GameSnapshot>): GameSnapshot =>
  ({
    id: 'g',
    status: 'running',
    white: { spec: { route: 'random' } },
    black: { spec: { route: 'stockfish', elo: 1500 } },
    ...over
  }) as GameSnapshot

const pending = (attemptNumber: number): Partial<GameSnapshot> => ({
  status: 'awaiting-illegal-decision',
  pendingIllegal: { color: 'w', moveText: 'Qh5', reason: 'not-legal', attemptNumber }
})

const series = (over: Partial<SeriesState>): SeriesState =>
  ({ id: 's', config: { name: 'A series' }, status: 'running', games: [], ...over }) as SeriesState

describe('what a game wants of the admin', () => {
  const running = { status: 'running' as const }

  it('is a decision on an illegal move, each one once', () => {
    const first = snapshot(pending(1))
    expect(gameWants(running, first, false)).toEqual({
      title: 'an illegal move is waiting',
      body: 'Random mover v Stockfish 1500: Qh5'
    })
    expect(gameWants(first, first, false)).toBeNull()
    expect(gameWants(first, snapshot(pending(2)), false)).not.toBeNull()
  })

  it('is to raise a spending cap, once it is reached', () => {
    const capped = snapshot({ status: 'paused', capped: true, statusNote: 'The cap.' })
    expect(gameWants(running, capped, false)).toEqual({
      title: 'a spending cap was reached',
      body: 'Random mover v Stockfish 1500: The cap.'
    })
    expect(gameWants(capped, capped, false)).toBeNull()
  })

  it('is to know of a usage limit, as it is reached', () => {
    const limited = snapshot({ status: 'waiting-for-limit', statusNote: 'limit reached' })
    expect(gameWants(running, limited, true)?.title).toBe('a usage limit was reached')
    expect(gameWants(limited, limited, true)).toBeNull()
  })

  it('is to know that it ended, unless the admin ended it or a series is playing it', () => {
    const ended = snapshot({ status: 'finished', termination: 'checkmate' })
    expect(gameWants(running, ended, false)?.title).toBe('a game has ended')
    expect(gameWants(running, ended, true)).toBeNull()
    expect(gameWants(ended, ended, false)).toBeNull()
    expect(gameWants(undefined, ended, false)).toBeNull()
    for (const termination of ['admin-decision', 'aborted'] as const) {
      expect(gameWants(running, snapshot({ status: 'finished', termination }), false)).toBeNull()
    }
    // One stopped by an error is news.
    const failed = snapshot({ status: 'interrupted', termination: 'error' })
    expect(gameWants(running, failed, false)).not.toBeNull()
  })

  it('is nothing for a move, or a pause', () => {
    expect(gameWants(running, snapshot({}), false)).toBeNull()
    expect(gameWants(running, snapshot({ status: 'paused' }), false)).toBeNull()
  })
})

describe('what a series wants of the admin', () => {
  it('is to know that it ended, or stopped by itself', () => {
    expect(seriesWants({ status: 'running' }, series({ status: 'finished' }))?.title).toBe(
      'a series has ended'
    )
    expect(
      seriesWants({ status: 'running' }, series({ status: 'paused', note: 'The cap.' }))?.body
    ).toBe('A series: The cap.')
    expect(seriesWants({ status: 'running' }, series({ status: 'paused' }))).toBeNull()
    expect(seriesWants(undefined, series({ status: 'finished' }))).toBeNull()
  })

  it('shows how far the running ones have got', () => {
    const games = ['done', 'failed', 'playing', 'pending'].map((status) => ({ status }))
    expect(seriesProgress([series({ games } as Partial<SeriesState>)])).toBe(0.5)
    expect(seriesProgress([series({ status: 'finished', games } as Partial<SeriesState>)])).toBe(-1)
    expect(seriesProgress([])).toBe(-1)
  })
})

describe('being told', () => {
  function desk(inFront: boolean, notices: boolean): { desk: Desk; log: string[] } {
    const log: string[] = []
    return {
      log,
      desk: {
        inFront: () => inFront,
        flash: (on) => log.push(`flash ${on}`),
        title: (text) => log.push(text),
        notify: (want: Want) => log.push(`notice: ${want.title}`),
        notices: () => notices
      }
    }
  }

  it('flashes and says so in the title when the window is not in front', () => {
    const { desk: d, log } = desk(false, false)
    const attention = new Attention(d)
    attention.game(snapshot({}), false)
    attention.game(snapshot(pending(1)), false)
    expect(log).toEqual(['flash true', 'AI Chess: an illegal move is waiting'])
    attention.seen()
    expect(log.slice(2)).toEqual(['flash false', 'AI Chess'])
  })

  it('shows a notice as well only when they are switched on', () => {
    const { desk: d, log } = desk(false, true)
    new Attention(d).game(snapshot(pending(1)), false)
    expect(log).toContain('notice: an illegal move is waiting')
  })

  it('does nothing at all while the window is in front', () => {
    const { desk: d, log } = desk(true, true)
    new Attention(d).game(snapshot(pending(1)), false)
    expect(log).toEqual([])
  })
})
