// A model reached through the `claude` program, on a Claude subscription.
//
// --safe-mode keeps the login but leaves out the user's CLAUDE.md, hooks, plugins and MCP
// servers, so nothing of theirs reaches the game. --tools "" removes every tool.

import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Usage } from '@shared/types'
import {
  ProviderError,
  RateLimitError,
  type LlmBackend,
  type LlmReply,
  type LlmSession,
  type SessionOptions
} from '../types'
import { looksLikeLimit, missingProgramMessage, run, type Runner } from './run'

export interface ClaudeCliOptions {
  model: string
  effort?: string
  /** An empty folder for this seat: the CLI files its sessions by working folder. */
  cwd: string
  command?: string
  runner?: Runner
}

interface ClaudeResult {
  result?: string
  session_id?: string
  is_error?: boolean
  api_error_status?: number | null
  duration_ms?: number
  usage?: {
    input_tokens?: number
    cache_creation_input_tokens?: number
    cache_read_input_tokens?: number
    output_tokens?: number
    output_tokens_details?: { thinking_tokens?: number }
  }
  permission_denials?: { tool_name?: string }[]
}

export function parseClaudeResult(stdout: string): ClaudeResult | null {
  const text = stdout.trim()
  if (!text) return null
  try {
    return JSON.parse(text) as ClaudeResult
  } catch {
    // With some settings the CLI prints log lines first; the result is the last line.
    const last = text.split(/\r?\n/).filter(Boolean).pop() ?? ''
    try {
      return JSON.parse(last) as ClaudeResult
    } catch {
      return null
    }
  }
}

export function claudeUsage(result: ClaudeResult): Usage | undefined {
  const u = result.usage
  if (!u) return undefined
  return {
    inputTokens:
      (u.input_tokens ?? 0) +
      (u.cache_creation_input_tokens ?? 0) +
      (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens ?? 0,
    cachedInputTokens: u.cache_read_input_tokens ?? 0,
    reasoningTokens: u.output_tokens_details?.thinking_tokens ?? 0
  }
}

class ClaudeCliSession implements LlmSession {
  /** The CLI's id for this conversation once it exists. */
  private sessionId: string | null = null

  constructor(
    private readonly backend: ClaudeCliBackend,
    private readonly options: SessionOptions,
    /** A conversation to copy on the first message. */
    private forkFrom: string | null = null
  ) {}

  fork(): LlmSession {
    if (!this.sessionId) return new ClaudeCliSession(this.backend, this.options)
    return new ClaudeCliSession(this.backend, this.options, this.sessionId)
  }

  async send(message: string, signal?: AbortSignal): Promise<LlmReply> {
    const { model, effort, cwd } = this.backend.options
    const args = [
      '-p',
      '--safe-mode',
      '--tools',
      '',
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--output-format',
      'json',
      '--model',
      model
    ]
    if (effort) args.push('--effort', effort)

    let newId: string | null = null
    if (this.sessionId) {
      args.push('--resume', this.sessionId)
    } else if (this.forkFrom) {
      args.push('--resume', this.forkFrom, '--fork-session')
    } else {
      // The system prompt is recorded with the conversation on its first message and reused
      // after. It goes by file, so no argument ever holds more than one line of text.
      const systemFile = join(cwd, 'system.md')
      mkdirSync(cwd, { recursive: true })
      writeFileSync(systemFile, this.options.system, 'utf8')
      args.push('--system-prompt-file', systemFile)
      if (this.options.persist) {
        newId = randomUUID()
        args.push('--session-id', newId)
      } else {
        args.push('--no-session-persistence')
      }
    }

    const started = Date.now()
    const out = await this.backend.run(args, message, signal)
    const result = parseClaudeResult(out.stdout)
    const errorText = result?.is_error
      ? (result.result ?? '')
      : !result
        ? out.stderr || out.stdout
        : ''
    if (!result || result.is_error) {
      if (result?.api_error_status === 429 || looksLikeLimit(errorText)) {
        throw new RateLimitError(errorText.trim().slice(0, 300) || 'Claude usage limit reached')
      }
      throw new ProviderError(
        `The claude program failed${out.code ? ` (exit ${out.code})` : ''}: ${errorText.trim().slice(0, 300) || 'no output'}`
      )
    }

    if (this.options.persist || this.forkFrom) {
      this.sessionId = result.session_id ?? newId ?? this.sessionId
      this.forkFrom = null
    }
    const denied = (result.permission_denials ?? []).map((d) => d.tool_name ?? 'tool')
    return {
      text: result.result ?? '',
      usage: claudeUsage(result),
      // A subscription is not billed per call.
      costUsd: 0,
      durationMs: result.duration_ms ?? Date.now() - started,
      toolUse: denied.length ? denied : undefined
    }
  }
}

export class ClaudeCliBackend implements LlmBackend {
  private readonly runner: Runner
  private readonly command: string

  constructor(readonly options: ClaudeCliOptions) {
    this.runner = options.runner ?? run
    this.command = options.command ?? 'claude'
  }

  openSession(options: SessionOptions): LlmSession {
    return new ClaudeCliSession(this, options)
  }

  async run(
    args: string[],
    input: string,
    signal?: AbortSignal
  ): Promise<{ stdout: string; stderr: string; code: number | null }> {
    mkdirSync(this.options.cwd, { recursive: true })
    try {
      return await this.runner(this.command, args, { cwd: this.options.cwd, input, signal })
    } catch (error) {
      const missing = missingProgramMessage(this.command, error)
      if (missing) throw new ProviderError(missing)
      throw error
    }
  }
}
