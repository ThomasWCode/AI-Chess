// The contract between the main process and the UI. Both sides import these types,
// so a call and its answer cannot drift apart.

import type {
  ChatEntry,
  Color,
  GameAction,
  GameConfig,
  GameSummary,
  GameView,
  ModelChoice,
  Outcome,
  Route,
  RouteStatus,
  StoredGame
} from './types'

export interface AppInfo {
  version: string
  electron: string
  node: string
  /** Where games and the database are kept. */
  dataDir: string
}

export interface ModelList {
  models: ModelChoice[]
  /** Set when the route could not be asked and a built-in list is shown instead. */
  note?: string
}

/** What the UI can ask the main process to do. */
export interface Api {
  getAppInfo(): Promise<AppInfo>
  getRouteStatus(): Promise<RouteStatus>
  listModels(route: Route, refresh?: boolean): Promise<ModelList>

  startGame(config: GameConfig): Promise<Outcome<string>>
  /** A game being played, or a stored one. */
  getGame(id: string): Promise<GameView | null>
  /** Games being played now, newest first. */
  listActiveGames(): Promise<GameView[]>
  gameAction(id: string, action: GameAction): Promise<Outcome>
  chat(id: string, color: Color, message: string, mode: ChatEntry['mode']): Promise<Outcome>

  listGames(): Promise<GameSummary[]>
  loadGame(id: string): Promise<StoredGame | null>
  deleteGame(id: string): Promise<Outcome>
  /** Asks where to save, and writes the game there as PGN. `value` is false when cancelled. */
  savePgn(id: string): Promise<Outcome<boolean>>
  /** Asks for a PGN file and adds its games to the library. `value` is how many were added. */
  importPgn(): Promise<Outcome<number>>
  /** Has the engine look again, for longer, at every move of a finished game. */
  analyseGame(id: string): Promise<Outcome>

  /** Calls back whenever a game being played changes. Returns a function that stops it. */
  onGameUpdate(listener: (view: GameView) => void): () => void
}

/** One channel name per Api method. */
export const channels = {
  getAppInfo: 'app:info',
  getRouteStatus: 'app:routes',
  listModels: 'models:list',
  startGame: 'game:start',
  getGame: 'game:get',
  listActiveGames: 'game:active',
  gameAction: 'game:action',
  chat: 'game:chat',
  listGames: 'library:list',
  loadGame: 'library:load',
  deleteGame: 'library:delete',
  savePgn: 'library:save-pgn',
  importPgn: 'library:import-pgn',
  analyseGame: 'library:analyse',
  onGameUpdate: 'game:update'
} as const satisfies Record<keyof Api, string>
