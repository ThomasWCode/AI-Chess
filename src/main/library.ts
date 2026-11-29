// What the library can do to games that are no longer being played: bring them in from a PGN
// file, and have the engine look at them again.

import type { GameSnapshot, GameView, MoveEval, MoveRecord, Outcome } from '@shared/types'
import { gameFromPgn, splitPgn } from './core/pgnImport'
import type { SearchLimit } from './engine/uci'
import { toView, type GameManager } from './games'
import type { Store } from './store/store'

/**
 * Adds every game in a PGN file to the library and returns how many. All of them are read
 * before any is saved, so a file with one bad game adds nothing: bringing the corrected file
 * in again then cannot double the good ones.
 */
export function importGames(store: Store, text: string): number {
  const texts = splitPgn(text)
  if (!texts.length) throw new Error('That file holds no games.')
  const games = texts.map((pgn, index) => {
    try {
      return gameFromPgn(pgn)
    } catch (error) {
      const which = texts.length > 1 ? `Game ${index + 1} of ${texts.length}` : 'The game'
      throw new Error(
        `${which} could not be read as PGN, so nothing was added: ${error instanceof Error ? error.message : error}`,
        { cause: error }
      )
    }
  })
  for (const game of games) store.saveGame(game, { w: [], b: [] })
  return games.length
}

/** The part of the analyst this needs, so a test can stand in for it. */
export interface Judge {
  judge(move: MoveRecord, limit?: SearchLimit, drewTheGame?: boolean): Promise<MoveEval | null>
}

/**
 * Whether a move ended its game in a draw by repetition. The position after such a move does
 * not show the draw, so the engine has to be told.
 */
export function endedInDraw(
  game: Pick<GameSnapshot, 'termination' | 'moves'>,
  ply: number
): boolean {
  return game.termination === 'threefold-repetition' && ply === game.moves.length
}

export interface ReanalyseDeps {
  games: GameManager
  store: Store
  judge: Judge
  /** Tells the window about each verdict as it arrives. */
  send: (view: GameView) => void
}

/** Has the engine look again, for longer, at every move of a game that is over. */
export async function reanalyse(
  deps: ReanalyseDeps,
  id: string,
  limit: SearchLimit
): Promise<Outcome> {
  const { games, store, judge } = deps
  if (games.active().some((view) => view.game.id === id)) {
    return { ok: false, error: 'This game is still being played.' }
  }

  // A game played since the app was opened is still held in memory, and that copy is what
  // every later look at the game reads. The verdicts go there, and it saves itself.
  const runner = games.runner(id)
  if (runner) {
    const game = runner.snapshot()
    for (const move of game.moves) {
      const verdict = await judge.judge(move, limit, endedInDraw(game, move.ply))
      // Deleted while the engine was looking: there is nothing left to add to.
      if (games.runner(id) !== runner) return { ok: true }
      if (verdict) runner.setEval(move.ply, verdict)
    }
    games.resave(id)
    return { ok: true }
  }

  const stored = store.loadGame(id)
  if (!stored) return { ok: false, error: 'That game is not in the library.' }
  for (const move of stored.game.moves) {
    const verdict = await judge.judge(move, limit, endedInDraw(stored.game, move.ply))
    if (!store.hasGame(id)) return { ok: true }
    if (verdict) move.eval = verdict
    deps.send(toView(stored.game))
  }
  store.saveGame(stored.game, stored.transcripts, stored.seriesId)
  return { ok: true }
}
