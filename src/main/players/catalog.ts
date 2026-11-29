// Which models each route offers, and which efforts each model takes. Asked of the route
// itself where it can say, with a short built-in list to fall back on.

import type Anthropic from '@anthropic-ai/sdk'
import type OpenAI from 'openai'
import type { ModelList } from '@shared/ipc'
import type { ModelChoice, Route } from '@shared/types'
import { anthropicClient, isPreAdaptive } from './api/anthropicApi'
import { openAiClient, takesReasoning } from './api/openaiApi'
import { readKey, type KeySource } from './api/keys'
import { run, type Runner } from './cli/run'

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const OPENAI_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** The aliases the claude program takes; each means the newest model of that family. */
const CLAUDE_CLI_MODELS: ModelChoice[] = ['fable', 'opus', 'sonnet', 'haiku'].map((id) => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  efforts: CLAUDE_EFFORTS
}))

const ANTHROPIC_FALLBACK: ModelChoice[] = [
  'claude-fable-5-2',
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5'
].map((id) => ({ id, name: id, efforts: CLAUDE_EFFORTS }))

const OPENAI_FALLBACK: ModelChoice[] = [
  'gpt-6.2-astra',
  'gpt-6.2-sol',
  'gpt-6.1-terra',
  'gpt-6-luna'
].map((id) => ({ id, name: id, efforts: OPENAI_EFFORTS }))

interface CodexModel {
  slug?: string
  display_name?: string
  visibility?: string
  default_reasoning_level?: string
  supported_reasoning_levels?: ({ effort?: string } | string)[]
}

/** Reads the catalogue `codex debug models` prints. */
export function parseCodexModels(stdout: string): ModelChoice[] {
  const parsed = JSON.parse(stdout) as CodexModel[] | { models?: CodexModel[] }
  const list = Array.isArray(parsed) ? parsed : (parsed.models ?? [])
  return list
    .filter((m) => m.slug && m.visibility !== 'hide')
    .map((m) => ({
      id: m.slug!,
      name: m.display_name ?? m.slug!,
      efforts: (m.supported_reasoning_levels ?? [])
        .map((level) => (typeof level === 'string' ? level : level.effort))
        .filter((e): e is string => Boolean(e)),
      defaultEffort: m.default_reasoning_level
    }))
}

type Capability = { supported?: boolean } & Record<string, unknown>

/** Reads which efforts a Claude model takes from the Models API's capability tree. */
export function anthropicChoice(model: Anthropic.ModelInfo): ModelChoice {
  const effort = (model.capabilities as Record<string, Capability> | null | undefined)?.effort
  const efforts =
    effort?.supported === false
      ? []
      : effort
        ? CLAUDE_EFFORTS.filter((level) => (effort[level] as Capability | undefined)?.supported)
        : isPreAdaptive(model.id)
          ? []
          : CLAUDE_EFFORTS
  return { id: model.id, name: model.display_name || model.id, efforts }
}

/** Keeps the models that answer in text; the key also lists audio, image and realtime ones. */
export function isOpenAiChatModel(id: string): boolean {
  if (!/^(gpt-\d|o\d|chatgpt)/.test(id)) return false
  return !/audio|image|realtime|transcribe|tts|search|live|embedding|moderation|instruct|codex-auto|-\d{4}-\d{2}-\d{2}$/.test(
    id
  )
}

export function openAiChoice(model: OpenAI.Models.Model): ModelChoice {
  return {
    id: model.id,
    name: model.id,
    efforts: takesReasoning(model.id) ? OPENAI_EFFORTS : []
  }
}

export interface CatalogDeps {
  keys?: KeySource
  runner?: Runner
  /** Where the CLI programs are, read each time so a change in Settings takes effect. */
  commands?: () => { claude?: string; codex?: string }
  cwd: string
}

export class Catalog {
  private readonly cache = new Map<Route, ModelList>()

  constructor(private readonly deps: CatalogDeps) {}

  async models(route: Route, refresh = false): Promise<ModelList> {
    if (!refresh) {
      const cached = this.cache.get(route)
      if (cached) return cached
    }
    const list = await this.load(route)
    // A fallback list is not kept, so the next visit asks the route again.
    if (!list.note) this.cache.set(route, list)
    return list
  }

  private async load(route: Route): Promise<ModelList> {
    try {
      switch (route) {
        case 'claude-cli':
          return { models: CLAUDE_CLI_MODELS }
        case 'codex-cli': {
          const out = await (this.deps.runner ?? run)(
            this.deps.commands?.().codex || 'codex',
            ['debug', 'models'],
            { cwd: this.deps.cwd, input: '' }
          )
          const models = parseCodexModels(out.stdout)
          if (!models.length) throw new Error('the codex program listed no models')
          return { models }
        }
        case 'anthropic-api': {
          const key = readKey('anthropic', this.deps.keys)
          if (!key) return { models: ANTHROPIC_FALLBACK, note: 'No Anthropic API key was found.' }
          const models: ModelChoice[] = []
          for await (const model of anthropicClient(key).models.list())
            models.push(anthropicChoice(model))
          return { models }
        }
        case 'openai-api': {
          const key = readKey('openai', this.deps.keys)
          if (!key) return { models: OPENAI_FALLBACK, note: 'No OpenAI API key was found.' }
          const models: ModelChoice[] = []
          for await (const model of openAiClient(key).models.list()) {
            if (isOpenAiChatModel(model.id)) models.push(openAiChoice(model))
          }
          models.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }))
          return { models }
        }
        default:
          return { models: [] }
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      const fallback =
        route === 'anthropic-api'
          ? ANTHROPIC_FALLBACK
          : route === 'openai-api'
            ? OPENAI_FALLBACK
            : []
      return { models: fallback, note: `The list could not be read (${why.slice(0, 160)}).` }
    }
  }
}
