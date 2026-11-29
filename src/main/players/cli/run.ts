// Runs a command-line program once: text in on standard input, text out.

import { spawn } from 'node:child_process'
import { resolveLaunch, type Launch } from './launch'

export interface RunResult {
  stdout: string
  stderr: string
  code: number | null
}

export interface RunOptions {
  cwd: string
  input: string
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
  /** Handed the program's output as it comes. */
  onStdout?: (chunk: string) => void
}

export type Runner = (command: string, args: string[], options: RunOptions) => Promise<RunResult>

function abortError(): Error {
  const error = new Error('The request was aborted')
  error.name = 'AbortError'
  return error
}

export const run: Runner = (command, args, options) =>
  new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(abortError())
    let launch: Launch
    try {
      launch = resolveLaunch(command, args)
    } catch (error) {
      return reject(error)
    }
    const child = spawn(launch.file, launch.args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      windowsVerbatimArguments: launch.verbatim === true,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (settle: () => void): void => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', onAbort)
      settle()
    }
    const onAbort = (): void => {
      child.kill()
      finish(() => reject(abortError()))
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      // After a stop the program may still have something to say, and nobody is listening.
      if (!settled) options.onStdout?.(chunk)
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('error', (error) => finish(() => reject(error)))
    child.on('close', (code) => finish(() => resolve({ stdout, stderr, code })))
    // A program that exits before reading its input closes the pipe; that is its error to report, not ours.
    child.stdin.on('error', () => {})
    child.stdin.end(options.input)
  })

const LIMIT_WORDS = /rate.?limit|usage limit|quota|too many requests|limit reached|overloaded/i

/** Whether a CLI's error text means "you have used up your allowance", as opposed to a real failure. */
export function looksLikeLimit(text: string): boolean {
  return LIMIT_WORDS.test(text)
}

export function missingProgramMessage(command: string, error: unknown): string | null {
  if (error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
    return `The "${command}" program was not found. Install it, or set its path in Settings.`
  }
  return null
}
