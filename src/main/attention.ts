// What in a game or a series is for the admin to know about, and how they are told when the
// window is not in front of them.

import type { GameSnapshot } from '@shared/types'
import { seatTitle } from '@shared/types'
import type { SeriesState } from '@shared/series'

/** What is wanted, as the window's title says it, and the sentence a notice adds. */
export interface Want {
  title: string
  body: string
}

/** Where a game stood the last time it was looked at. */
export type Standing = Pick<GameSnapshot, 'status' | 'pendingIllegal' | 'capped'>

const isOver = (status: GameSnapshot['status']): boolean =>
  status === 'finished' || status === 'interrupted'

/**
 * What a change in a game wants of the admin, or null when it wants nothing. The end of a game
 * of a series is not news, and nor is one the admin brought about.
 */
export function gameWants(
  before: Standing | undefined,
  after: GameSnapshot,
  series: boolean
): Want | null {
  const who = `${seatTitle(after.white.spec)} v ${seatTitle(after.black.spec)}`
  const attempt = after.pendingIllegal?.attemptNumber
  if (
    after.status === 'awaiting-illegal-decision' &&
    (before?.status !== 'awaiting-illegal-decision' ||
      before.pendingIllegal?.attemptNumber !== attempt)
  ) {
    return {
      title: 'an illegal move is waiting',
      body: `${who}: ${after.pendingIllegal?.moveText || 'a reply with no move in it'}`
    }
  }
  if (after.capped && !before?.capped) {
    return { title: 'a spending cap was reached', body: `${who}: ${after.statusNote ?? ''}` }
  }
  if (after.status === 'waiting-for-limit' && before?.status !== 'waiting-for-limit') {
    return { title: 'a usage limit was reached', body: after.statusNote ?? who }
  }
  if (isOver(after.status) && before && !isOver(before.status) && !series) {
    if (after.termination === 'admin-decision' || after.termination === 'aborted') return null
    return { title: 'a game has ended', body: who }
  }
  return null
}

/** The same for a series: that it ended, or stopped by itself. */
export function seriesWants(
  before: Pick<SeriesState, 'status'> | undefined,
  after: SeriesState
): Want | null {
  if (before?.status !== 'running') return null
  if (after.status === 'finished') {
    return { title: 'a series has ended', body: after.config.name }
  }
  // Paused with a reason is the series' own doing; the admin's pause gives none.
  if (after.status === 'paused' && after.note) {
    return { title: 'a series has paused', body: `${after.config.name}: ${after.note}` }
  }
  return null
}

/** How much of the running series has been played, 0 to 1, or -1 when none is running. */
export function seriesProgress(all: SeriesState[]): number {
  const running = all.filter((state) => state.status === 'running')
  const games = running.flatMap((state) => state.games)
  if (!games.length) return -1
  return games.filter((g) => g.status === 'done' || g.status === 'failed').length / games.length
}

/** The window, as far as being told goes, so a test can stand in for it. */
export interface Desk {
  /** Whether the admin has the window in front of them. */
  inFront: () => boolean
  flash: (on: boolean) => void
  title: (text: string) => void
  notify: (want: Want) => void
  /** Whether notices are switched on. */
  notices: () => boolean
}

export class Attention {
  private readonly games = new Map<string, Standing>()
  private readonly series = new Map<string, Pick<SeriesState, 'status'>>()

  constructor(private readonly desk: Desk) {}

  game(after: GameSnapshot, ofSeries: boolean): void {
    const want = gameWants(this.games.get(after.id), after, ofSeries)
    if (isOver(after.status)) this.games.set(after.id, { status: after.status })
    else
      this.games.set(after.id, {
        status: after.status,
        pendingIllegal: after.pendingIllegal,
        capped: after.capped
      })
    if (want) this.raise(want)
  }

  seriesChanged(after: SeriesState): void {
    const want = seriesWants(this.series.get(after.id), after)
    this.series.set(after.id, { status: after.status })
    if (want) this.raise(want)
  }

  private raise(want: Want): void {
    if (this.desk.inFront()) return
    this.desk.flash(true)
    this.desk.title(`AI Chess: ${want.title}`)
    if (this.desk.notices()) this.desk.notify(want)
  }

  /** The admin has come back to the window. */
  seen(): void {
    this.desk.flash(false)
    this.desk.title('AI Chess')
  }
}
