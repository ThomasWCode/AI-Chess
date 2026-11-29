// Plays one game from the command line, with no window: the same game code the app runs.
//
//   npm run play -- --white claude-cli:haiku:low:blind --black codex-cli:gpt-6-luna:low:board
//
// A seat is `route:model:effort:level`, or `random`. Routes: claude-cli, codex-cli,
// anthropic-api, openai-api. Levels: blind, moves, board, board+legal.
// Options: --max-plies N (default 400), --retries N (illegal answers allowed per turn,
// default 3), --commentary, --opening "e4 e5 Nf3", --data <folder> (default ./data).

import { join, resolve } from 'node:path'
import {
  DEFAULT_MAX_PLIES,
  INFO_LEVELS,
  isLlmRoute,
  moveNumberOf,
  withSeatCommentary,
  type GameConfig,
  type InfoLevel,
  type Route,
  type SeatSpec
} from '@shared/types'
import { GameRunner } from '../src/main/core/gameRunner'
import { createPlayer } from '../src/main/players/factory'
import { Store } from '../src/main/store/store'

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

function parseSeat(text: string | undefined, side: string): SeatSpec {
  if (!text) fail(`Give --${side} a seat, for example claude-cli:haiku:low:board`)
  const [route, model, effort, level] = text.split(':')
  if (route === 'random') return { route: 'random' }
  if (!isLlmRoute(route as Route)) fail(`"${route}" is not a route this script can seat`)
  if (!model) fail(`--${side} needs a model, for example ${route}:haiku:low:board`)
  const infoLevel = (level ?? 'board') as InfoLevel
  if (!INFO_LEVELS.some((l) => l.id === infoLevel)) fail(`"${level}" is not an information level`)
  return { route: route as Route, model, effort: effort || undefined, infoLevel }
}

const args = process.argv.slice(2)
function option(name: string): string | undefined {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args[at + 1] : undefined
}

const config: GameConfig = withSeatCommentary({
  white: parseSeat(option('white'), 'white'),
  black: parseSeat(option('black'), 'black'),
  openingMoves: option('opening')?.split(/\s+/).filter(Boolean),
  illegalPolicy: { mode: 'auto', retries: Number(option('retries') ?? 3) },
  commentary: args.includes('--commentary'),
  maxPlies: Number(option('max-plies') ?? DEFAULT_MAX_PLIES),
  stepMode: false
})

const dataDir = resolve(option('data') ?? 'data')
const store = new Store(dataDir)
const id = crypto.randomUUID()
const deps = { sessionsDir: join(dataDir, 'sessions'), commentary: config.commentary }
const runner = new GameRunner(
  config,
  { w: createPlayer(config.white, 'w', id, deps), b: createPlayer(config.black, 'b', id, deps) },
  { id }
)

console.log(`White: ${runner.snapshot().white.label}`)
console.log(`Black: ${runner.snapshot().black.label}`)

runner.onMove((move, snapshot) => {
  const number = moveNumberOf(move) + (move.color === 'w' ? '.' : '...')
  const seconds = move.durationMs !== undefined ? `${(move.durationMs / 1000).toFixed(1)}s` : ''
  const tokens = move.usage ? `${move.usage.inputTokens} in / ${move.usage.outputTokens} out` : ''
  const retries = move.attempts.length
    ? `after ${move.attempts.length} illegal: ${move.attempts.map((a) => a.moveText || '(none)').join(', ')}`
    : ''
  const why = move.comment ? `"${move.comment}"` : ''
  console.log(
    [`${number} ${move.san}`.padEnd(12), seconds, tokens, retries, why].filter(Boolean).join('  ')
  )
  store.saveGame(snapshot, runner.transcripts())
})
runner.onChange((snapshot) => {
  if (snapshot.status === 'waiting-for-limit' && snapshot.resumesAt) {
    console.log(
      `${snapshot.statusNote}. Waiting until ${new Date(snapshot.resumesAt).toLocaleTimeString()}.`
    )
  }
})

async function main(): Promise<void> {
  const end = await runner.run()
  store.saveGame(end, runner.transcripts())
  store.close()

  console.log('')
  console.log(
    `Result: ${end.result ?? 'none'} (${end.termination})${end.statusNote ? ` ${end.statusNote}` : ''}`
  )
  for (const seat of [end.white, end.black]) {
    const cost = seat.costUnknown ? 'cost unknown' : `$${seat.costUsd.toFixed(4)}`
    console.log(
      `${seat.label}: ${(seat.thinkingMs / 1000).toFixed(1)}s thinking, ${seat.illegalAttempts} illegal answers, ${cost}`
    )
  }
  console.log(`Saved in ${store.gamesDir}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
