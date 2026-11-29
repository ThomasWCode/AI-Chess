// Turns a seat as chosen on the setup screen into a player that can be asked for moves.

import { join } from 'node:path'
import type { Color, SeatSpec } from '@shared/types'
import { AnthropicApiBackend, anthropicClient } from './api/anthropicApi'
import { OpenAiApiBackend, openAiClient } from './api/openaiApi'
import { KEY_VARIABLES, readKey, type KeySource } from './api/keys'
import type { PriceRow } from './api/pricing'
import { ClaudeCliBackend } from './cli/claudeCli'
import { CodexCliBackend } from './cli/codexCli'
import { LlmPlayer } from './llmPlayer'
import { isScripted, scriptedBackend } from '../testing/scriptedRoute'
import { HumanPlayer, RandomPlayer } from './simple'
import { ProviderError, type LlmBackend, type Player } from './types'

export interface PlayerDeps {
  /** A folder the CLI routes can keep their sessions under. */
  sessionsDir: string
  commentary: boolean
  prices?: PriceRow[]
  /** Paths to the CLI programs, when they are not on the PATH. */
  commands?: { claude?: string; codex?: string }
  keys?: KeySource
  /** Makes a Stockfish player; absent until an engine is set up. */
  engine?: (seat: SeatSpec) => Player
}

function need(value: string | undefined, what: string): string {
  if (!value) throw new ProviderError(`This seat has no ${what} chosen.`)
  return value
}

function backendFor(seat: SeatSpec, color: Color, gameId: string, deps: PlayerDeps): LlmBackend {
  const model = need(seat.model, 'model')
  if (isScripted(model)) return scriptedBackend(model)
  const cwd = join(deps.sessionsDir, gameId, color === 'w' ? 'white' : 'black')
  switch (seat.route) {
    case 'claude-cli':
      return new ClaudeCliBackend({
        model,
        effort: seat.effort,
        cwd,
        command: deps.commands?.claude || undefined
      })
    case 'codex-cli':
      return new CodexCliBackend({
        model,
        effort: seat.effort,
        cwd,
        command: deps.commands?.codex || undefined
      })
    case 'anthropic-api': {
      const key = readKey('anthropic', deps.keys)
      if (!key) {
        throw new ProviderError(
          `No Anthropic API key was found. Set the ${KEY_VARIABLES.anthropic} variable.`
        )
      }
      return new AnthropicApiBackend({
        model,
        effort: seat.effort,
        client: anthropicClient(key),
        prices: deps.prices
      })
    }
    case 'openai-api': {
      const key = readKey('openai', deps.keys)
      if (!key) {
        throw new ProviderError(
          `No OpenAI API key was found. Set the ${KEY_VARIABLES.openai} variable.`
        )
      }
      return new OpenAiApiBackend({
        model,
        effort: seat.effort,
        client: openAiClient(key),
        prices: deps.prices
      })
    }
    default:
      throw new ProviderError(`${seat.route} is not a model route.`)
  }
}

export function createPlayer(
  seat: SeatSpec,
  color: Color,
  gameId: string,
  deps: PlayerDeps
): Player {
  switch (seat.route) {
    case 'human':
      return new HumanPlayer(seat)
    case 'random':
      return new RandomPlayer(seat)
    case 'stockfish':
      if (!deps.engine) throw new ProviderError('No chess engine is set up yet.')
      return deps.engine(seat)
    default:
      return new LlmPlayer(seat, color, backendFor(seat, color, gameId, deps), {
        commentary: seat.commentary ?? deps.commentary
      })
  }
}
