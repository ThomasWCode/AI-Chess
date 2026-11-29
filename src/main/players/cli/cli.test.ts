import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProviderError, RateLimitError } from '../types'
import { ClaudeCliBackend, parseClaudeResult } from './claudeCli'
import { CodexCliBackend, parseCodexEvents, reasoningLines } from './codexCli'
import { looksLikeLimit, type Runner } from './run'

interface Call {
  command: string
  args: string[]
  input: string
}

function recording(outputs: { stdout: string; stderr?: string; code?: number }[]): {
  runner: Runner
  calls: Call[]
} {
  const calls: Call[] = []
  const runner: Runner = async (command, args, options) => {
    calls.push({ command, args, input: options.input })
    const next = outputs.shift()
    if (!next) throw new Error('no more output scripted')
    return { stdout: next.stdout, stderr: next.stderr ?? '', code: next.code ?? 0 }
  }
  return { runner, calls }
}

const claudeOut = (over: object): string =>
  JSON.stringify({
    result: 'MOVE: e4',
    session_id: 'session-1',
    is_error: false,
    duration_ms: 900,
    usage: {
      input_tokens: 2,
      cache_creation_input_tokens: 100,
      cache_read_input_tokens: 1000,
      output_tokens: 4,
      output_tokens_details: { thinking_tokens: 3 }
    },
    ...over
  })

const cwd = (): string => mkdtempSync(join(tmpdir(), 'aichess-test-'))

describe('the claude program', () => {
  it('starts a conversation with tools off, the user’s setup left out, and the system prompt', async () => {
    const { runner, calls } = recording([{ stdout: claudeOut({}) }])
    const backend = new ClaudeCliBackend({ model: 'haiku', effort: 'low', cwd: cwd(), runner })
    const reply = await backend
      .openSession({ system: 'You play chess.', persist: true })
      .send('Your move.')

    const { args, input } = calls[0]
    expect(input).toBe('Your move.')
    expect(args).toContain('--safe-mode')
    expect(args[args.indexOf('--tools') + 1]).toBe('')
    // The system prompt goes by file, so no argument holds more than one line.
    expect(readFileSync(args[args.indexOf('--system-prompt-file') + 1], 'utf8')).toBe(
      'You play chess.'
    )
    expect(args).not.toContain('--system-prompt')
    expect(args[args.indexOf('--model') + 1]).toBe('haiku')
    expect(args[args.indexOf('--effort') + 1]).toBe('low')
    expect(args).toContain('--session-id')
    expect(reply).toMatchObject({
      text: 'MOVE: e4',
      costUsd: 0,
      durationMs: 900,
      usage: { inputTokens: 1102, outputTokens: 4, cachedInputTokens: 1000, reasoningTokens: 3 }
    })
  })

  it('resumes the same conversation on the next message', async () => {
    const { runner, calls } = recording([{ stdout: claudeOut({}) }, { stdout: claudeOut({}) }])
    const session = new ClaudeCliBackend({ model: 'haiku', cwd: cwd(), runner }).openSession({
      system: 's',
      persist: true
    })
    await session.send('one')
    await session.send('two')
    expect(calls[1].args[calls[1].args.indexOf('--resume') + 1]).toBe('session-1')
    expect(calls[1].args).not.toContain('--system-prompt-file')
    expect(calls[1].args).toContain('--safe-mode')
  })

  it('copies a conversation for a fork, then continues the copy', async () => {
    const { runner, calls } = recording([
      { stdout: claudeOut({}) },
      { stdout: claudeOut({ session_id: 'session-2' }) },
      { stdout: claudeOut({ session_id: 'session-2' }) }
    ])
    const session = new ClaudeCliBackend({ model: 'haiku', cwd: cwd(), runner }).openSession({
      system: 's',
      persist: true
    })
    await session.send('one')
    const copy = session.fork()
    await copy.send('aside')
    await copy.send('more')
    expect(calls[1].args).toContain('--fork-session')
    expect(calls[1].args[calls[1].args.indexOf('--resume') + 1]).toBe('session-1')
    expect(calls[2].args).not.toContain('--fork-session')
    expect(calls[2].args[calls[2].args.indexOf('--resume') + 1]).toBe('session-2')
  })

  it('keeps nothing for a single question', async () => {
    const { runner, calls } = recording([{ stdout: claudeOut({}) }])
    await new ClaudeCliBackend({ model: 'haiku', cwd: cwd(), runner })
      .openSession({ system: 's', persist: false })
      .send('one')
    expect(calls[0].args).toContain('--no-session-persistence')
    expect(calls[0].args).not.toContain('--session-id')
  })

  it('tells a usage limit from any other failure', async () => {
    const limit = recording([
      { stdout: claudeOut({ is_error: true, api_error_status: 429, result: 'slow down' }) }
    ])
    const broken = recording([{ stdout: '', stderr: 'crashed', code: 1 }])
    const open = (runner: Runner): Promise<unknown> =>
      new ClaudeCliBackend({ model: 'haiku', cwd: cwd(), runner })
        .openSession({ system: 's', persist: false })
        .send('one')
    await expect(open(limit.runner)).rejects.toBeInstanceOf(RateLimitError)
    await expect(open(broken.runner)).rejects.toBeInstanceOf(ProviderError)
  })

  it('reads a result that follows other lines of output', () => {
    expect(parseClaudeResult('some log line\n{"result":"e4"}')?.result).toBe('e4')
    expect(parseClaudeResult('not json at all')).toBeNull()
  })
})

const codexOut = (text: string, thread = 'thread-1', extra: object[] = []): string =>
  [
    { type: 'thread.started', thread_id: thread },
    { type: 'turn.started' },
    ...extra,
    { type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } },
    {
      type: 'turn.completed',
      usage: {
        input_tokens: 12855,
        cached_input_tokens: 12000,
        output_tokens: 10,
        reasoning_output_tokens: 6
      }
    }
  ]
    .map((e) => JSON.stringify(e))
    .join('\n')

describe('the codex program', () => {
  it('starts a conversation with the shell tools off and our system prompt in place of its own', async () => {
    const { runner, calls } = recording([{ stdout: codexOut('MOVE: e4') }])
    const dir = cwd()
    const reply = await new CodexCliBackend({ model: 'gpt-test', effort: 'low', cwd: dir, runner })
      .openSession({ system: 'You play chess.', persist: true })
      .send('Your move.')

    const { args, input } = calls[0]
    expect(args.slice(0, 1)).toEqual(['exec'])
    expect(args[args.length - 1]).toBe('-')
    expect(input).toBe('Your move.')
    expect(args).toContain('--ignore-user-config')
    expect(args.join(' ')).toContain('--disable shell_tool')
    expect(args.join(' ')).toContain('--disable unified_exec')
    expect(args).toContain('model_reasoning_effort=low')
    expect(args[args.indexOf('-s') + 1]).toBe('read-only')
    expect(args).not.toContain('--ephemeral')
    const instructions = args.find((a) => a.startsWith('model_instructions_file='))!
    const file = JSON.parse(instructions.slice('model_instructions_file='.length)) as string
    expect(readFileSync(file, 'utf8')).toBe('You play chess.')
    expect(reply).toMatchObject({
      text: 'MOVE: e4',
      costUsd: 0,
      usage: { inputTokens: 12855, outputTokens: 10, cachedInputTokens: 12000, reasoningTokens: 6 }
    })
    expect(reply.toolUse).toBeUndefined()
  })

  it('resumes, forks and asks single questions with the right subcommand', async () => {
    const { runner, calls } = recording([
      { stdout: codexOut('a') },
      { stdout: codexOut('b') },
      { stdout: codexOut('c', 'thread-2') },
      { stdout: codexOut('d') }
    ])
    const backend = new CodexCliBackend({ model: 'gpt-test', cwd: cwd(), runner })
    const session = backend.openSession({ system: 's', persist: true })
    await session.send('one')
    await session.send('two')
    await session.fork().send('aside')
    await backend.openSession({ system: 's', persist: false }).send('single')

    expect(calls[1].args.slice(0, 3)).toEqual(['exec', 'resume', 'thread-1'])
    expect(calls[2].args.slice(0, 3)).toEqual(['exec', 'fork', 'thread-1'])
    expect(calls[3].args).toContain('--ephemeral')
  })

  it('passes on reasoning as it is printed, whatever pieces the output comes in', () => {
    const said: string[] = []
    const read = reasoningLines((text) => said.push(text))
    const line = (item: object): string => JSON.stringify({ type: 'item.completed', item }) + '\n'
    const all =
      line({ type: 'reasoning', text: 'The centre.' }) +
      'not an event\n' +
      line({ type: 'reasoning', text: 'The knights.' }) +
      line({ type: 'agent_message', text: 'MOVE: e4' })
    for (let at = 0; at < all.length; at += 7) read(all.slice(at, at + 7))
    expect(said).toEqual(['The centre.', '\nThe knights.'])
  })

  it('reports any tool the model used', () => {
    const turn = parseCodexEvents(
      codexOut('MOVE: e4', 'thread-1', [
        { type: 'item.completed', item: { id: 'x', type: 'command_execution' } },
        { type: 'item.completed', item: { id: 'y', type: 'reasoning', text: 'Thinking about e4.' } }
      ])
    )
    expect(turn.toolUse).toEqual(['command_execution'])
    expect(turn.reasoning).toBe('Thinking about e4.')
    expect(turn.text).toBe('MOVE: e4')
  })

  it('tells a usage limit from any other failure', async () => {
    const limit = recording([
      { stdout: JSON.stringify({ type: 'error', message: 'You have hit your usage limit.' }) }
    ])
    const broken = recording([{ stdout: '', stderr: 'not logged in', code: 1 }])
    const open = (runner: Runner): Promise<unknown> =>
      new CodexCliBackend({ model: 'gpt-test', cwd: cwd(), runner })
        .openSession({ system: 's', persist: false })
        .send('one')
    await expect(open(limit.runner)).rejects.toBeInstanceOf(RateLimitError)
    await expect(open(broken.runner)).rejects.toBeInstanceOf(ProviderError)
  })
})

describe('looksLikeLimit', () => {
  it('recognises the ways a limit is worded', () => {
    expect(looksLikeLimit('Rate limit exceeded')).toBe(true)
    expect(looksLikeLimit('You have hit your usage limit')).toBe(true)
    expect(looksLikeLimit('file not found')).toBe(false)
  })
})
