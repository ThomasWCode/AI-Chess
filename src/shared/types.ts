// The vocabulary of a game: who plays, what they are told, what happened.
// Pure types and small pure helpers only, so the UI and the main process can both import it.

export type Color = 'w' | 'b'

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/** How much of the position a model is given each turn. */
export type InfoLevel = 'blind' | 'moves' | 'board' | 'board+legal'

export const INFO_LEVELS: { id: InfoLevel; name: string; short?: string; about: string }[] = [
  {
    id: 'blind',
    name: 'Blind',
    about: "Told only the opponent's moves. It has to remember the position."
  },
  { id: 'moves', name: 'Move list', about: 'Given every move so far each turn, but no board.' },
  { id: 'board', name: 'Board', about: 'Given the position and the moves each turn.' },
  {
    id: 'board+legal',
    name: 'Board and legal moves',
    short: 'Board + legal',
    about: 'Given the position, the moves and the list of legal moves.'
  }
]

/** How a seat's moves are produced. */
export type Route =
  'claude-cli' | 'codex-cli' | 'anthropic-api' | 'openai-api' | 'stockfish' | 'random' | 'human'

export const LLM_ROUTES: Route[] = ['claude-cli', 'codex-cli', 'anthropic-api', 'openai-api']

export function isLlmRoute(route: Route): boolean {
  return LLM_ROUTES.includes(route)
}

/** One side of a game, as chosen on the setup screen. */
export interface SeatSpec {
  route: Route
  /** Model id, for the four model routes. */
  model?: string
  /** Reasoning effort, for the four model routes. */
  effort?: string
  /** For the four model routes. */
  infoLevel?: InfoLevel
  /** Stockfish's limited strength. */
  elo?: number
  /** Stockfish's time per move. */
  moveTimeMs?: number
  /** A human's name. */
  name?: string
  /** For the four model routes: whether it is asked for a line of reasoning with each move. */
  commentary?: boolean
}

const ROUTE_NAMES: Record<Route, string> = {
  'claude-cli': 'Claude CLI',
  'codex-cli': 'Codex CLI',
  'anthropic-api': 'Anthropic API',
  'openai-api': 'OpenAI API',
  stockfish: 'Stockfish',
  random: 'Random mover',
  human: 'Human'
}

export function routeName(route: Route): string {
  return ROUTE_NAMES[route]
}

/**
 * The identity ratings are kept under. Two seats with the same key are the same competitor:
 * the same route, model, effort and information level.
 */
export function competitorKey(seat: SeatSpec): string {
  switch (seat.route) {
    case 'stockfish':
      return `stockfish:${seat.elo ?? 'full'}`
    case 'random':
      return 'random'
    case 'human':
      return `human:${(seat.name ?? 'Human').trim() || 'Human'}`
    default:
      return [
        seat.route,
        seat.model ?? '?',
        seat.effort ?? 'default',
        seat.infoLevel ?? 'board',
        // Only when it is on, so every key from before it was part of one is unchanged.
        ...(seat.commentary ? ['reasons'] : [])
      ].join(':')
  }
}

export function competitorLabel(seat: SeatSpec): string {
  switch (seat.route) {
    case 'stockfish':
      return seat.elo ? `Stockfish ${seat.elo}` : 'Stockfish (full strength)'
    case 'random':
      return 'Random mover'
    case 'human':
      return (seat.name ?? 'Human').trim() || 'Human'
    default: {
      const level = INFO_LEVELS.find(
        (l) => l.id === (seat.infoLevel ?? 'board')
      )!.name.toLowerCase()
      const effort = seat.effort ? `, ${seat.effort}` : ''
      const reasons = seat.commentary ? ', with reasons' : ''
      return `${seat.model ?? '?'} (${routeName(seat.route)}${effort}, ${level}${reasons})`
    }
  }
}

/**
 * A seat with whether it is asked for its reasoning written on it. Until 1.4.0 that was settled
 * once for a whole game or series, so a seat from before says nothing of it.
 */
export function asPlayed(whole: { commentary?: boolean } | undefined, seat: SeatSpec): SeatSpec {
  if (!isLlmRoute(seat.route) || seat.commentary !== undefined || !whole?.commentary) return seat
  return { ...seat, commentary: true }
}

/** A game's settings with each seat saying for itself whether it is asked for its reasoning. */
export function withSeatCommentary(config: GameConfig): GameConfig {
  return {
    ...config,
    white: asPlayed(config, config.white),
    black: asPlayed(config, config.black),
    commentary: false
  }
}

/** Who a side of a game was: the identity its ratings and figures are kept under. */
export function competitorOf(
  game: Pick<GameSnapshot, 'config' | 'white' | 'black'>,
  color: Color
): { spec: SeatSpec; key: string; label: string } {
  const seat = color === 'w' ? game.white : game.black
  const spec = asPlayed(game.config, seat.spec)
  return spec === seat.spec
    ? { spec, key: seat.key, label: seat.label }
    : { spec, key: competitorKey(spec), label: competitorLabel(spec) }
}

/** The short name of who is in a seat: the model, the engine, or the person. */
export function seatTitle(seat: SeatSpec): string {
  return isLlmRoute(seat.route) ? (seat.model ?? '?') : competitorLabel(seat)
}

/** How much of the position a model seat is given, by name. Empty for other seats. */
export function seatLevel(seat: SeatSpec): string {
  if (!isLlmRoute(seat.route)) return ''
  return INFO_LEVELS.find((l) => l.id === (seat.infoLevel ?? 'board'))!.name
}

/** The same in as few words as a label has room for. */
export function seatLevelShort(seat: SeatSpec): string {
  if (!isLlmRoute(seat.route)) return ''
  const level = INFO_LEVELS.find((l) => l.id === (seat.infoLevel ?? 'board'))!
  return level.short ?? level.name
}

/** How a model seat is reached and how hard it thinks: `Anthropic API, low effort`. Empty for other seats. */
export function seatRoute(seat: SeatSpec): string {
  if (!isLlmRoute(seat.route)) return ''
  return [
    routeName(seat.route),
    seat.effort ? `${seat.effort} effort` : '',
    seat.commentary ? 'with reasons' : ''
  ]
    .filter(Boolean)
    .join(', ')
}

/** How a model seat is set up, in words: `Anthropic API, low effort, told the board`. Empty for other seats. */
export function seatDetail(seat: SeatSpec): string {
  return [seatRoute(seat), seatLevel(seat).toLowerCase()].filter(Boolean).join(', ')
}

/** What happens when a model gives an illegal move. */
export type IllegalPolicy =
  /** Pause and let the admin choose: retry, play it anyway, or forfeit. */
  | { mode: 'ask' }
  /** For unattended games: retry up to `retries` times, then forfeit. */
  | { mode: 'auto'; retries: number }

export interface GameConfig {
  white: SeatSpec
  black: SeatSpec
  /** Where the game starts, if not the usual position. */
  startFen?: string
  /** Moves already played before the players take over, in SAN. */
  openingMoves?: string[]
  openingName?: string
  illegalPolicy: IllegalPolicy
  /** Until 1.4.0, whether the models were asked for their reasoning. Each seat says so now. */
  commentary: boolean
  /** The game is drawn when this many half-moves have been played. */
  maxPlies: number
  /** Wait for the admin before every move. */
  stepMode: boolean
  /** A move that comes back sooner than this is held until it has passed, in milliseconds. */
  minMoveMs?: number
  /** The game pauses when its API calls have cost this many dollars. */
  budgetUsd?: number
}

export const DEFAULT_MAX_PLIES = 400

export interface Usage {
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
  reasoningTokens?: number
}

export function addUsage(a: Usage | undefined, b: Usage | undefined): Usage | undefined {
  if (!a) return b
  if (!b) return a
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedInputTokens: (a.cachedInputTokens ?? 0) + (b.cachedInputTokens ?? 0),
    reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0)
  }
}

/** A move as squares, enough to play it whether or not the rules allow it. */
export interface SquareMove {
  from: string
  to: string
  promotion?: 'q' | 'r' | 'b' | 'n'
}

export type IllegalReason =
  /** No move could be found in the reply. */
  | 'no-move-found'
  /** A move was found, but the rules do not allow it. */
  | 'not-legal'

/** One answer from a player that was not a legal move. */
export interface Attempt {
  /** The move as the player gave it, or '' when none was found. */
  moveText: string
  reason: IllegalReason
  rawReply?: string
  /** A summary of the thinking behind it, where the route provides one. */
  reasoningSummary?: string
  durationMs?: number
  usage?: Usage
  costUsd?: number
  /** What the admin or the automatic rule did about it. */
  outcome: 'retried' | 'played-anyway' | 'forfeited'
}

export type MoveClass = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder'

export type Piece = 'p' | 'n' | 'b' | 'r' | 'q'

/** Why the engine marked a move down, from its own line of play and the pieces along it. */
export type Why =
  /** The move ended the game level when its player was ahead. */
  | { kind: 'draws'; how: 'repetition' | 'stalemate' | 'insufficient-material' | 'fifty-move-rule' }
  | { kind: 'allows-mate'; moves: number }
  | { kind: 'missed-mate'; moves: number }
  /** The piece that moved is taken at once, for whatever `won` holds. */
  | { kind: 'hangs-moved'; piece: Piece; square: string; won: Piece[] }
  /** Another piece is taken where it stands, for nothing. */
  | { kind: 'hangs'; piece: Piece; square: string }
  | { kind: 'loses'; lost: Piece[]; won: Piece[]; promotes?: Piece; moves: number }
  | { kind: 'missed-win'; won: Piece[]; lost: Piece[]; promotes?: Piece }
  /**
   * None of the above. `none`: no material is lost in the line. `anyway`: no more is lost than
   * the engine's own choice loses. `unsettled`: the line ends in the middle of an exchange.
   */
  | { kind: 'position'; material: 'none' | 'anyway' | 'unsettled' }

/** The engine's view of a move. Scores are from White's side. */
export interface MoveEval {
  /** White's chance of winning after the move, 0 to 100. This is what the eval bar shows. */
  win: number
  /** Centipawns after the move, when no mate is in sight. */
  cp?: number
  /** Moves to mate after the move: positive when White mates, 0 when the move was mate. */
  mate?: number
  /** The engine's choice in the position before the move, in UCI. */
  bestMove?: string
  /** The same move in standard notation. */
  bestSan?: string
  /** How many points of winning chance the mover gave up, 0 to 100. */
  winLoss?: number
  accuracy?: number
  class?: MoveClass
  depth?: number
  /** The engine's choice in the position after the move, in UCI. */
  nextBest?: string
  /** How things stood before the move. Kept, with the three below, for a move that was marked down. */
  before?: { win: number; cp?: number; mate?: number }
  /** The engine's line after the move, in standard notation. */
  line?: string[]
  /** The engine's own choice in place of the move, and how it expected play to go on. */
  bestLine?: string[]
  why?: Why
}

export interface MoveRecord {
  /** 1 for White's first move, 2 for Black's reply, and so on. */
  ply: number
  color: Color
  /** Standard notation, or long notation such as `Ng1-e5` for a move the rules do not allow. */
  san: string
  /** From-square, to-square and any promotion piece, such as `e2e4` or `e7e8q`. */
  uci: string
  fenBefore: string
  fenAfter: string
  /** False for an illegal move the admin let stand. */
  legal: boolean
  source: 'player' | 'admin' | 'opening'
  rawReply?: string
  /** The model's own line of reasoning, when commentary is on. */
  comment?: string
  /** A summary of the model's thinking, where the route provides one. */
  reasoningSummary?: string
  durationMs?: number
  usage?: Usage
  costUsd?: number
  /** Answers given before this move that were not legal. */
  attempts: Attempt[]
  eval?: MoveEval
}

export type GameResult = '1-0' | '0-1' | '1/2-1/2'

export type Termination =
  | 'checkmate'
  | 'stalemate'
  | 'insufficient-material'
  | 'fifty-move-rule'
  | 'threefold-repetition'
  | 'move-cap'
  | 'illegal-move-forfeit'
  | 'king-captured'
  | 'admin-decision'
  | 'aborted'
  | 'error'
  /** A game brought in from a PGN file, which does not say how it ended. */
  | 'unknown'

export type GameStatus =
  | 'ready'
  | 'running'
  | 'paused'
  /** A model gave an illegal move and the admin has to choose what happens. */
  | 'awaiting-illegal-decision'
  /** A route hit its usage limit; the game continues by itself once the wait is over. */
  | 'waiting-for-limit'
  | 'finished'
  /** Stopped by an error or by the admin, with no result. */
  | 'interrupted'

/** An illegal move waiting for the admin. */
export interface PendingIllegal {
  color: Color
  moveText: string
  reason: IllegalReason
  rawReply?: string
  /** A summary of the thinking behind it, where the route provides one. */
  reasoningSummary?: string
  /** How the app reads the move as squares, when it can tell which piece was meant. */
  reading?: SquareMove
  /** How many illegal answers this turn so far, this one included. */
  attemptNumber: number
}

/** Why a game does not count for ratings. */
export interface GameFlags {
  /** An illegal move was let stand. */
  illegalPlayed?: boolean
  /** The admin spoke into a model's game session. */
  interfered?: boolean
  /** The admin forced a move, took one back or decided the result. */
  adminAltered?: boolean
  /** A model used a tool during the game. */
  toolUse?: boolean
  /** The game was not played here: it came from a PGN file. */
  imported?: boolean
}

export interface SeatState {
  spec: SeatSpec
  key: string
  label: string
  costUsd: number
  /** True when a call's cost could not be worked out because the model has no price set. */
  costUnknown?: boolean
  usage?: Usage
  thinkingMs: number
  illegalAttempts: number
}

/** One line of a conversation between the admin and a model. */
export interface ChatEntry {
  at: number
  color: Color
  /** `side` leaves the game untouched; `game` is said into the game itself. */
  mode: 'side' | 'game'
  from: 'admin' | 'model'
  text: string
}

/** Where a model playing blind said the pieces were, when it was asked aside. */
export interface Recall {
  at: number
  color: Color
  /** How many moves had been played. */
  ply: number
  /** What it said. */
  text: string
  /** The board it described, as the first part of a FEN; absent when it could not be read. */
  placement?: string
  /** How many squares it had wrong, when it could be read. */
  wrong?: number
}

/** Some of what a model says it is thinking, sent as it comes and never kept. */
export interface ThinkingText {
  /** The game. */
  id: string
  color: Color
  /** The move it is thinking about. */
  ply: number
  /** When it was asked: which request the text belongs to. */
  since: number
  text: string
  /** Where in the whole of it this starts. */
  at: number
}

/** Everything the UI needs to draw a game, sent whole after every change. */
export interface GameSnapshot {
  id: string
  config: GameConfig
  status: GameStatus
  /** A sentence for the admin about the current status, when there is something to say. */
  statusNote?: string
  /** Whether the game is waiting for the admin before every move, as it stands now. */
  stepMode: boolean
  /** The rule for illegal answers as it stands now; the one it started with when absent. */
  illegalPolicy?: IllegalPolicy
  /** The spending cap as it stands now, in dollars; the one it started with when absent. */
  budgetUsd?: number
  /** Set while the game is paused because it has reached its spending cap. */
  capped?: boolean
  /** Set while a move that came back sooner than the game's pace is being held. */
  holding?: boolean
  /** Set when the game will pause once the move being thought about has been played. */
  pausing?: boolean
  fen: string
  startFen: string
  turn: Color
  moves: MoveRecord[]
  result?: GameResult
  termination?: Termination
  flags: GameFlags
  white: SeatState
  black: SeatState
  /** Which side is being waited on, and since when (ms since 1970). */
  thinking?: { color: Color; since: number }
  pendingIllegal?: PendingIllegal
  /** Illegal answers in a turn that never produced a move: the turn a game was forfeited on. */
  unplayedAttempts?: { color: Color; attempts: Attempt[] }
  chat: ChatEntry[]
  /** Where models playing blind said the pieces were. */
  recalls?: Recall[]
  /** When the wait for a usage limit ends (ms since 1970). */
  resumesAt?: number
  createdAt: number
  startedAt?: number
  finishedAt?: number
}

/** A game counts for ratings when it finished with a result and nothing bent it. */
export function isRated(game: Pick<GameSnapshot, 'status' | 'result' | 'flags'>): boolean {
  return (
    game.status === 'finished' &&
    game.result !== undefined &&
    !game.flags.illegalPlayed &&
    !game.flags.interfered &&
    !game.flags.adminAltered &&
    !game.flags.toolUse &&
    !game.flags.imported
  )
}

/** The move number a move was played at, read from the position it was played in. */
export function moveNumberOf(move: Pick<MoveRecord, 'fenBefore'>): number {
  return Number(move.fenBefore.split(' ')[5]) || 1
}

export function other(color: Color): Color {
  return color === 'w' ? 'b' : 'w'
}

export function colorName(color: Color): string {
  return color === 'w' ? 'White' : 'Black'
}

/** One thing said to or by a model player. */
export interface TranscriptEntry {
  at: number
  from: 'app' | 'model' | 'admin'
  /** `system` is the instructions a model is given before anything else. */
  kind: 'system' | 'turn' | 'retry' | 'reply' | 'side-chat' | 'game-chat'
  text: string
  /** How many moves had been played when it was said. */
  ply?: number
}

/** A game as it is kept on disk: one JSON file holding everything. */
export interface StoredGame {
  version: 1
  /** The series the game was played in, if any. */
  seriesId?: string
  game: GameSnapshot
  transcripts: Record<Color, TranscriptEntry[]>
}

/** A game as a row in a list. */
export interface GameSummary {
  id: string
  createdAt: number
  finishedAt?: number
  status: GameStatus
  result?: GameResult
  termination?: Termination
  rated: boolean
  whiteKey: string
  whiteLabel: string
  blackKey: string
  blackLabel: string
  plies: number
  opening?: string
  costUsd: number
  flags: GameFlags
  seriesId?: string
}

/** A model a route offers, for the setup screen. */
export interface ModelChoice {
  id: string
  name: string
  /** The reasoning efforts it takes; empty when it takes none. */
  efforts: string[]
  defaultEffort?: string
}

/** The chess engine found on this computer. */
export interface EngineStatus {
  found: boolean
  /** Its own name, such as `Stockfish 19`. */
  name?: string
  /** The strengths it can be limited to. */
  eloMin?: number
  eloMax?: number
  /** Why it cannot be used, when it was looked for and not found or would not start. */
  note?: string
}

/** What is set up on this computer, so the setup screen can say what is missing. */
export interface RouteStatus {
  anthropicKey: boolean
  openaiKey: boolean
  engine: EngineStatus
}

/** A game with what the board needs to let someone move on it. */
export interface GameView {
  game: GameSnapshot
  /** For the position on the board: each square a piece can move from, and where to. */
  destinations: Record<string, string[]>
  /** Whether the side to move is in check. */
  check: boolean
  /** How many of its positions the engine has still to look at properly. */
  judging?: number
  /** Set for a game a series is playing. */
  series?: boolean
}

/** The admin's answer to an illegal move. */
export type IllegalDecision =
  | { action: 'retry' }
  /** Let the move stand. `move` is given when the admin made it by hand. */
  | { action: 'play'; move?: SquareMove }
  | { action: 'forfeit' }

/** Everything the admin can do to a running game. */
export type GameAction =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'step' }
  | { type: 'set-step-mode'; on: boolean }
  | { type: 'cancel-thinking' }
  | { type: 'decide-illegal'; decision: IllegalDecision }
  /** What is done about illegal answers from here on, one that is waiting included. */
  | { type: 'set-illegal-policy'; policy: IllegalPolicy }
  /** Moves the spending cap. A game paused at it goes on if that is enough. */
  | { type: 'set-budget'; budgetUsd: number }
  | { type: 'force-move'; move: SquareMove }
  | { type: 'human-move'; move: SquareMove }
  | { type: 'adjudicate'; result: GameResult }
  | { type: 'abort' }
  | { type: 'take-back' }

export type Outcome<T = undefined> =
  ({ ok: true } & (T extends undefined ? unknown : { value: T })) | { ok: false; error: string }

/** The average accuracy of each side's own moves in a game, or undefined for a side with none judged. */
export function gameAccuracy(
  moves: Pick<MoveRecord, 'color' | 'eval' | 'source'>[]
): Record<Color, number | undefined> {
  const of = (color: Color): number | undefined => {
    const scores = moves
      .filter((m) => m.color === color && m.source !== 'opening' && m.eval?.accuracy !== undefined)
      .map((m) => m.eval!.accuracy!)
    return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : undefined
  }
  return { w: of('w'), b: of('b') }
}
