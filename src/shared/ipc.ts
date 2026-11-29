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
  SeatSpec,
  StoredGame,
  ThinkingText,
  TranscriptEntry
} from './types'
import type { SeriesConfig, SeriesEstimate, SeriesState } from './series'
import type { AppSettings, SettingsView } from './settings'
import type { RatingChange, StatsReport } from './stats'

export interface AppInfo {
  version: string
  electron: string
  node: string
  /** Where games and the database are kept. */
  dataDir: string
  /** Set when a script is driving the app: it makes no sound. */
  quiet: boolean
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
  getSettings(): Promise<SettingsView>
  /** Saves the settings and returns them as they were stored. */
  saveSettings(settings: AppSettings): Promise<SettingsView>
  /** Opens the folder the games are kept in. */
  openDataFolder(): Promise<void>
  listModels(route: Route, refresh?: boolean): Promise<ModelList>

  startGame(config: GameConfig): Promise<Outcome<string>>
  /** The API models of these seats that have no price, whose cost cannot be counted. */
  unpricedModels(seats: SeatSpec[]): Promise<string[]>
  /** A game being played, or a stored one. */
  getGame(id: string): Promise<GameView | null>
  /** Games being played now, newest first. */
  listActiveGames(): Promise<GameView[]>
  gameAction(id: string, action: GameAction): Promise<Outcome>
  chat(id: string, color: Color, message: string, mode: ChatEntry['mode']): Promise<Outcome>
  /** Asks a model playing blind where it thinks the pieces are. Costs one call. */
  recall(id: string, color: Color): Promise<Outcome>
  /** Everything said to and by each model of a game, played now or kept. */
  getTranscript(id: string): Promise<Record<Color, TranscriptEntry[]> | null>
  /** What the model a game is waiting on has said it is thinking so far, or null. */
  getThinking(id: string): Promise<ThinkingText | null>
  /** The position after each move of a line, for showing it on the board. */
  lineFens(fen: string, sans: string[]): Promise<string[]>
  copyText(text: string): Promise<void>
  /** Asks where to save, and writes the text there. `value` is false when cancelled. */
  saveText(name: string, text: string): Promise<Outcome<boolean>>

  listGames(): Promise<GameSummary[]>
  loadGame(id: string): Promise<StoredGame | null>
  deleteGame(id: string): Promise<Outcome>
  /** Asks where to save, and writes the game there as PGN. `value` is false when cancelled. */
  savePgn(id: string): Promise<Outcome<boolean>>
  /** Asks for a PGN file and adds its games to the library. `value` is how many were added. */
  importPgn(): Promise<Outcome<number>>
  /** Has the engine look again, for longer, at every move of a finished game. */
  analyseGame(id: string): Promise<Outcome>

  /** Rankings and statistics from every finished game. */
  getStats(): Promise<StatsReport>
  /** What a game did to the ratings; null when it does not count. */
  getRatingChange(id: string): Promise<RatingChange | null>

  listSeries(): Promise<SeriesState[]>
  /** How many games a series would be, and what it is likely to cost. */
  estimateSeries(config: SeriesConfig): Promise<Outcome<SeriesEstimate>>
  startSeries(config: SeriesConfig): Promise<Outcome<string>>
  /** `budgetUsd` gives a paused series a new spending cap as it resumes. */
  seriesAction(
    id: string,
    action: 'pause' | 'resume' | 'stop' | 'delete',
    budgetUsd?: number
  ): Promise<Outcome>

  /** Calls back whenever a game being played changes. Returns a function that stops it. */
  onGameUpdate(listener: (view: GameView) => void): () => void
  /** Calls back with each piece of what a model says it is thinking. Returns a function that stops it. */
  onThinking(listener: (piece: ThinkingText) => void): () => void
  /** Calls back whenever a series changes. Returns a function that stops it. */
  onSeriesUpdate(listener: (state: SeriesState) => void): () => void
}

/** The methods that are events from the main process, not calls to it. */
export type ApiEvent = 'onGameUpdate' | 'onThinking' | 'onSeriesUpdate'

/** One channel name per Api method. */
export const channels = {
  getAppInfo: 'app:info',
  getRouteStatus: 'app:routes',
  getSettings: 'settings:get',
  saveSettings: 'settings:save',
  openDataFolder: 'app:open-data',
  listModels: 'models:list',
  startGame: 'game:start',
  unpricedModels: 'models:unpriced',
  getGame: 'game:get',
  listActiveGames: 'game:active',
  gameAction: 'game:action',
  chat: 'game:chat',
  recall: 'game:recall',
  getTranscript: 'game:transcript',
  getThinking: 'game:thinking-so-far',
  lineFens: 'game:line',
  copyText: 'app:copy',
  saveText: 'app:save-text',
  listGames: 'library:list',
  loadGame: 'library:load',
  deleteGame: 'library:delete',
  savePgn: 'library:save-pgn',
  importPgn: 'library:import-pgn',
  analyseGame: 'library:analyse',
  getStats: 'stats:get',
  getRatingChange: 'stats:change',
  listSeries: 'series:list',
  estimateSeries: 'series:estimate',
  startSeries: 'series:start',
  seriesAction: 'series:action',
  onGameUpdate: 'game:update',
  onThinking: 'game:thinking',
  onSeriesUpdate: 'series:update'
} as const satisfies Record<keyof Api, string>
