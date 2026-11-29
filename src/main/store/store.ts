// Where games are kept. Each game is one JSON file, which holds everything and is what gets
// committed; the SQLite database beside them is an index for lists and statistics, and is
// rebuilt from the files whenever a file is missing from it.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  competitorOf,
  isRated,
  type Color,
  type GameFlags,
  type GameSnapshot,
  type GameSummary,
  type StoredGame,
  type TranscriptEntry
} from '@shared/types'
import type { SeriesState } from '@shared/series'
import { toPgn } from '../core/pgn'

// Raise this when the games or moves tables change shape. They are an index of the game files,
// so they are simply dropped and filled again; settings and series are kept.
const SCHEMA_VERSION = 3

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS series (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  file TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,
  result TEXT,
  termination TEXT,
  rated INTEGER NOT NULL,
  white_key TEXT NOT NULL,
  white_label TEXT NOT NULL,
  black_key TEXT NOT NULL,
  black_label TEXT NOT NULL,
  plies INTEGER NOT NULL,
  opening TEXT,
  cost REAL NOT NULL,
  white_cost REAL NOT NULL,
  black_cost REAL NOT NULL,
  flags TEXT NOT NULL,
  series_id TEXT
);
CREATE INDEX IF NOT EXISTS games_created ON games (created_at DESC);
CREATE TABLE IF NOT EXISTS moves (
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  ply INTEGER NOT NULL,
  color TEXT NOT NULL,
  san TEXT NOT NULL,
  legal INTEGER NOT NULL,
  source TEXT NOT NULL,
  duration_ms INTEGER,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost REAL,
  illegal_attempts INTEGER NOT NULL,
  eval_cp INTEGER,
  eval_mate INTEGER,
  win_loss REAL,
  accuracy REAL,
  class TEXT,
  PRIMARY KEY (game_id, ply)
);
`

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'player'
  )
}

function seatSlug(game: GameSnapshot, color: Color): string {
  const seat = color === 'w' ? game.white : game.black
  return slug(seat.spec.model ?? seat.label)
}

/** `2026-11-28_2231_claude-haiku-5-5_vs_gpt-6-luna_ab12cd34`: readable in a folder, unique by the id. */
export function fileStem(game: GameSnapshot): string {
  const d = new Date(game.createdAt)
  const two = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}_${two(d.getUTCHours())}${two(d.getUTCMinutes())}`
  return `${stamp}_${seatSlug(game, 'w')}_vs_${seatSlug(game, 'b')}_${game.id.slice(0, 8)}`
}

interface GameRow {
  id: string
  file: string
  created_at: number
  finished_at: number | null
  status: string
  result: string | null
  termination: string | null
  rated: number
  white_key: string
  white_label: string
  black_key: string
  black_label: string
  plies: number
  opening: string | null
  cost: number
  flags: string
  series_id: string | null
}

function toSummary(row: GameRow): GameSummary {
  return {
    id: row.id,
    createdAt: row.created_at,
    finishedAt: row.finished_at ?? undefined,
    status: row.status as GameSummary['status'],
    result: (row.result ?? undefined) as GameSummary['result'],
    termination: (row.termination ?? undefined) as GameSummary['termination'],
    rated: row.rated === 1,
    whiteKey: row.white_key,
    whiteLabel: row.white_label,
    blackKey: row.black_key,
    blackLabel: row.black_label,
    plies: row.plies,
    opening: row.opening ?? undefined,
    costUsd: row.cost,
    flags: JSON.parse(row.flags) as GameFlags,
    seriesId: row.series_id ?? undefined
  }
}

export class Store {
  readonly gamesDir: string
  private readonly db: DatabaseSync

  constructor(readonly dataDir: string) {
    this.gamesDir = join(dataDir, 'games')
    mkdirSync(this.gamesDir, { recursive: true })
    this.db = new DatabaseSync(join(dataDir, 'aichess.db'))
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    const found = this.db.prepare("SELECT value FROM meta WHERE key = 'schema'").get() as
      { value: string } | undefined
    const outdated = found !== undefined && found.value !== String(SCHEMA_VERSION)
    if (outdated) this.db.exec('DROP TABLE IF EXISTS moves; DROP TABLE IF EXISTS games;')
    this.db.exec(SCHEMA)
    this.db
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'
      )
      .run('schema', String(SCHEMA_VERSION))
    // An index made by an older version was just emptied: fill it again from the game files.
    if (outdated) this.syncWithFiles()
  }

  close(): void {
    this.db.close()
  }

  // ---- games ----------------------------------------------------------------------------

  /** Writes a game's files and its rows. Safe to call after every move. */
  saveGame(
    game: GameSnapshot,
    transcripts: Record<Color, TranscriptEntry[]>,
    seriesId?: string
  ): void {
    const known = this.db.prepare('SELECT file, series_id FROM games WHERE id = ?').get(game.id) as
      { file: string; series_id: string | null } | undefined
    const stem = known?.file ?? fileStem(game)
    // A later save that does not name the series keeps the one the game already has.
    const series = seriesId ?? known?.series_id ?? undefined
    const stored: StoredGame = {
      version: 1,
      ...(series ? { seriesId: series } : {}),
      game,
      transcripts
    }
    // Written beside the target and renamed over it, so a crash never leaves half a file.
    const target = join(this.gamesDir, `${stem}.json`)
    writeFileSync(`${target}.tmp`, JSON.stringify(stored, null, 1), 'utf8')
    renameSync(`${target}.tmp`, target)
    writeFileSync(join(this.gamesDir, `${stem}.pgn`), toPgn(game), 'utf8')
    this.index(game, stem, series)
  }

  private index(game: GameSnapshot, stem: string, seriesId?: string): void {
    const white = competitorOf(game, 'w')
    const black = competitorOf(game, 'b')
    this.db.exec('BEGIN')
    try {
      this.db
        .prepare(
          `INSERT INTO games (id, file, created_at, finished_at, status, result, termination, rated,
             white_key, white_label, black_key, black_label, plies, opening, cost, white_cost,
             black_cost, flags, series_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             finished_at = excluded.finished_at, status = excluded.status, result = excluded.result,
             termination = excluded.termination, rated = excluded.rated, plies = excluded.plies,
             cost = excluded.cost, white_cost = excluded.white_cost,
             black_cost = excluded.black_cost, flags = excluded.flags,
             series_id = COALESCE(excluded.series_id, games.series_id)`
        )
        .run(
          game.id,
          stem,
          game.createdAt,
          game.finishedAt ?? null,
          game.status,
          game.result ?? null,
          game.termination ?? null,
          isRated(game) ? 1 : 0,
          white.key,
          white.label,
          black.key,
          black.label,
          game.moves.length,
          game.config.openingName ?? null,
          game.white.costUsd + game.black.costUsd,
          game.white.costUsd,
          game.black.costUsd,
          JSON.stringify(game.flags),
          seriesId ?? null
        )
      this.db.prepare('DELETE FROM moves WHERE game_id = ?').run(game.id)
      const insert = this.db.prepare(
        `INSERT INTO moves (game_id, ply, color, san, legal, source, duration_ms, input_tokens,
           output_tokens, cost, illegal_attempts, eval_cp, eval_mate, win_loss, accuracy, class)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const move of game.moves) {
        insert.run(
          game.id,
          move.ply,
          move.color,
          move.san,
          move.legal ? 1 : 0,
          move.source,
          move.durationMs ?? null,
          move.usage?.inputTokens ?? null,
          move.usage?.outputTokens ?? null,
          move.costUsd ?? null,
          move.attempts.length,
          move.eval?.cp ?? null,
          move.eval?.mate ?? null,
          move.eval?.winLoss ?? null,
          move.eval?.accuracy ?? null,
          move.eval?.class ?? null
        )
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Every game, newest first. A row is small, so thousands of them are no burden. */
  listGames(): GameSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM games ORDER BY created_at DESC')
      .all() as unknown as GameRow[]
    return rows.map(toSummary)
  }

  loadGame(id: string): StoredGame | null {
    const row = this.db.prepare('SELECT file FROM games WHERE id = ?').get(id) as
      { file: string } | undefined
    if (!row) return null
    const path = join(this.gamesDir, `${row.file}.json`)
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8')) as StoredGame
  }

  /** Every game in full, oldest first. Read from the game files, which hold what the index does not. */
  allGames(): GameSnapshot[] {
    const rows = this.db.prepare('SELECT id FROM games ORDER BY created_at ASC').all() as {
      id: string
    }[]
    const games: GameSnapshot[] = []
    for (const { id } of rows) {
      const stored = this.loadGame(id)
      if (stored) games.push(stored.game)
    }
    return games
  }

  hasGame(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM games WHERE id = ?').get(id) !== undefined
  }

  deleteGame(id: string): void {
    const row = this.db.prepare('SELECT file FROM games WHERE id = ?').get(id) as
      { file: string } | undefined
    if (!row) return
    for (const ext of ['json', 'pgn'])
      rmSync(join(this.gamesDir, `${row.file}.${ext}`), { force: true })
    this.db.prepare('DELETE FROM games WHERE id = ?').run(id)
  }

  /**
   * Brings the index in line with the game files: files not yet in it are added (a fresh
   * clone, or a deleted database), and rows whose file has gone are dropped. Returns how many
   * were added.
   */
  syncWithFiles(): number {
    const indexed = new Map(
      (this.db.prepare('SELECT id, file FROM games').all() as { id: string; file: string }[]).map(
        (r) => [r.file, r.id]
      )
    )
    let added = 0
    const present = new Set<string>()
    for (const name of readdirSync(this.gamesDir)) {
      if (!name.endsWith('.json')) continue
      const stem = name.slice(0, -'.json'.length)
      present.add(stem)
      if (indexed.has(stem)) continue
      try {
        const stored = JSON.parse(readFileSync(join(this.gamesDir, name), 'utf8')) as StoredGame
        if (stored.version !== 1 || !stored.game?.id) continue
        this.index(stored.game, stem, stored.seriesId)
        added++
      } catch {
        // Not one of ours, or damaged: leave it alone.
      }
    }
    for (const [stem, id] of indexed) {
      if (!present.has(stem)) this.db.prepare('DELETE FROM games WHERE id = ?').run(id)
    }
    return added
  }

  /** Games left "running" by a crash or a closed window can never continue: mark them stopped. */
  closeAbandoned(): number {
    const rows = this.db
      .prepare("SELECT id, file FROM games WHERE status NOT IN ('finished', 'interrupted')")
      .all() as { id: string; file: string }[]
    let closed = 0
    for (const { id, file } of rows) {
      const stored = this.loadGame(id)
      if (!stored) continue
      if (stored.game.status === 'finished' || stored.game.status === 'interrupted') {
        // The file is what counts, and it says the game ended: a crash came between writing
        // it and updating this index. Bring the index up to date and leave the game alone.
        this.index(stored.game, file, stored.seriesId)
        continue
      }
      closed++
      stored.game.status = 'interrupted'
      stored.game.termination = 'aborted'
      stored.game.statusNote = 'The app closed while this game was being played.'
      stored.game.thinking = undefined
      stored.game.pendingIllegal = undefined
      this.saveGame(stored.game, stored.transcripts, stored.seriesId)
    }
    return closed
  }

  // ---- series ---------------------------------------------------------------------------

  saveSeries(state: SeriesState): void {
    this.db
      .prepare(
        'INSERT INTO series (id, created_at, state) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET state = excluded.state'
      )
      .run(state.id, state.createdAt, JSON.stringify(state))
  }

  listSeries(): SeriesState[] {
    const rows = this.db.prepare('SELECT state FROM series ORDER BY created_at DESC').all() as {
      state: string
    }[]
    const all: SeriesState[] = []
    for (const row of rows) {
      try {
        all.push(JSON.parse(row.state) as SeriesState)
      } catch {
        // A damaged row is left out, not allowed to stop the rest loading.
      }
    }
    return all
  }

  deleteSeries(id: string): void {
    this.db.prepare('DELETE FROM series WHERE id = ?').run(id)
  }

  /** What each competitor's finished games have cost on average, for estimating a series. */
  costHistory(): Map<string, { games: number; averageUsd: number }> {
    const rows = this.db
      .prepare(
        `SELECT key, COUNT(*) AS games, AVG(cost) AS average FROM (
           SELECT white_key AS key, white_cost AS cost FROM games WHERE status = 'finished'
           UNION ALL
           SELECT black_key AS key, black_cost AS cost FROM games WHERE status = 'finished'
         ) GROUP BY key`
      )
      .all() as { key: string; games: number; average: number }[]
    return new Map(rows.map((row) => [row.key, { games: row.games, averageUsd: row.average }]))
  }

  // ---- settings -------------------------------------------------------------------------

  getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      { value: string } | undefined
    if (!row) return fallback
    try {
      return JSON.parse(row.value) as T
    } catch {
      return fallback
    }
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'
      )
      .run(key, JSON.stringify(value))
  }
}
