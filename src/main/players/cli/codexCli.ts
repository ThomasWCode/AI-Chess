// A model reached through the `codex` program, on a ChatGPT subscription.
//
// The shell tools are switched off and the system prompt replaces Codex's own. What cannot be
// switched off from here: Codex still adds its skills list, its tool definitions and the
// user's global AGENTS.md. A game is flagged if the model uses any tool.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Usage } from '@shared/types'
import {
  ProviderError,
  RateLimitError,
  type LlmBackend,
  type LlmReply,
  type LlmSession,
  type OnThinking,
  type SessionOptions
} from '../types'
import { looksLikeLimit, missingProgramMessage, run, type Runner } from './run'

export interface CodexCliOptions {
  model: string
  effort?: string
  /** An empty folder for this seat. */
  cwd: string
  command?: string
  runner?: Runner
}

const DISABLED_FEATURES = [
  'shell_tool',
  'unified_exec',
  'plugins',
  'apps',
  'memories',
  'multi_agent',
  'image_generation',
  'browser_use',
  'computer_use',
  'goals',
  'sleep_tool',
  'view_image'
]

export interface CodexTurn {
  threadId?: string
  text: string
  reasoning?: string
  usage?: Usage
  toolUse: string[]
  error?: string
}

/** Item types that are the model talking or thinking; anything else is it doing something. */
const TALK = new Set(['agent_message', 'reasoning', 'user_message', 'error'])

interface CodexEvent {
  type?: string
  thread_id?: string
  message?: string
  error?: { message?: string }
  item?: { type?: string; text?: string }
  usage?: {
    input_tokens?: number
    cached_input_tokens?: number
    output_tokens?: number
    reasoning_output_tokens?: number
  }
}

/** Reads the JSON lines `codex exec --json` prints. */
export function parseCodexEvents(stdout: string): CodexTurn {
  const turn: CodexTurn = { text: '', toolUse: [] }
  const reasoning: string[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let event: CodexEvent
    try {
      event = JSON.parse(trimmed) as CodexEvent
    } catch {
      continue
    }
    if (event.type === 'thread.started' && event.thread_id) turn.threadId = event.thread_id
    if (event.type === 'error' && event.message) turn.error = event.message
    if (event.type === 'turn.failed') turn.error = event.error?.message ?? 'The turn failed'
    if (event.type === 'turn.completed' && event.usage) {
      turn.usage = {
        inputTokens: event.usage.input_tokens ?? 0,
        outputTokens: event.usage.output_tokens ?? 0,
        cachedInputTokens: event.usage.cached_input_tokens ?? 0,
        reasoningTokens: event.usage.reasoning_output_tokens ?? 0
      }
    }
    const item = event.item
    if (item?.type && (event.type === 'item.completed' || event.type === 'item.started')) {
      if (item.type === 'agent_message') {
        if (event.type === 'item.completed') turn.text = item.text ?? ''
      } else if (item.type === 'reasoning') {
        if (event.type === 'item.completed' && item.text) reasoning.push(item.text)
      } else if (!TALK.has(item.type) && !turn.toolUse.includes(item.type)) {
        turn.toolUse.push(item.type)
      }
    }
  }
  if (reasoning.length) turn.reasoning = reasoning.join('\n')
  return turn
}

/** Passes on each piece of reasoning as the program prints it. Takes output in any pieces. */
export function reasoningLines(onThinking: OnThinking): (chunk: string) => void {
  let rest = ''
  let some = false
  return (chunk) => {
    const lines = (rest + chunk).split(/\r?\n/)
    rest = lines.pop() ?? ''
    for (const line of lines) {
      const { reasoning } = parseCodexEvents(line)
      if (!reasoning) continue
      onThinking((some ? '\n' : '') + reasoning)
      some = true
    }
  }
}

class CodexCliSession implements LlmSession {
  private threadId: string | null = null

  constructor(
    private readonly backend: CodexCliBackend,
    private readonly options: SessionOptions,
    private forkFrom: string | null = null
  ) {}

  fork(): LlmSession {
    if (!this.threadId) return new CodexCliSession(this.backend, this.options)
    return new CodexCliSession(this.backend, this.options, this.threadId)
  }

  async send(message: string, signal?: AbortSignal, onThinking?: OnThinking): Promise<LlmReply> {
    const { model, effort, cwd } = this.backend.options
    mkdirSync(cwd, { recursive: true })
    const systemFile = join(cwd, 'system.md')
    writeFileSync(systemFile, this.options.system, 'utf8')

    const common = ['--skip-git-repo-check', '--ignore-user-config', '--ignore-rules']
    for (const feature of DISABLED_FEATURES) common.push('--disable', feature)
    common.push('-m', model)
    if (effort) common.push('-c', `model_reasoning_effort=${effort}`)
    // A TOML string: JSON's quoting is the same for a path.
    common.push('-c', `model_instructions_file=${JSON.stringify(systemFile)}`)
    common.push('--json')

    let args: string[]
    if (this.threadId) {
      args = ['exec', 'resume', this.threadId, ...common, '-']
    } else if (this.forkFrom) {
      args = ['exec', 'fork', this.forkFrom, ...common, '-']
    } else {
      args = ['exec', ...common, '-s', 'read-only', '-C', cwd]
      if (!this.options.persist) args.push('--ephemeral')
      args.push('-')
    }

    const started = Date.now()
    const out = await this.backend.run(
      args,
      message,
      signal,
      onThinking && reasoningLines(onThinking)
    )
    const turn = parseCodexEvents(out.stdout)
    const failed =
      turn.error ?? (out.code !== 0 || !turn.text ? out.stderr.trim() || 'no reply' : null)
    if (failed && !turn.text) {
      if (looksLikeLimit(failed)) throw new RateLimitError(failed.slice(0, 300))
      throw new ProviderError(
        `The codex program failed${out.code ? ` (exit ${out.code})` : ''}: ${failed.slice(0, 300)}`
      )
    }

    if ((this.options.persist || this.forkFrom) && turn.threadId) {
      this.threadId = turn.threadId
      this.forkFrom = null
    }
    return {
      text: turn.text,
      reasoningSummary: turn.reasoning,
      usage: turn.usage,
      // A subscription is not billed per call.
      costUsd: 0,
      durationMs: Date.now() - started,
      toolUse: turn.toolUse.length ? turn.toolUse : undefined
    }
  }
}

export class CodexCliBackend implements LlmBackend {
  private readonly runner: Runner
  private readonly command: string

  constructor(readonly options: CodexCliOptions) {
    this.runner = options.runner ?? run
    this.command = options.command ?? 'codex'
  }

  openSession(options: SessionOptions): LlmSession {
    return new CodexCliSession(this, options)
  }

  async run(
    args: string[],
    input: string,
    signal?: AbortSignal,
    onStdout?: (chunk: string) => void
  ): Promise<{ stdout: string; stderr: string; code: number | null }> {
    try {
      return await this.runner(this.command, args, {
        cwd: this.options.cwd,
        input,
        signal,
        ...(onStdout ? { onStdout } : {})
      })
    } catch (error) {
      const missing = missingProgramMessage(this.command, error)
      if (missing) throw new ProviderError(missing)
      throw error
    }
  }
}
