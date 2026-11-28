// Working out how to start a command-line program on Windows.
//
// A program installed by its own installer is a `.exe` and starts directly. One installed
// through npm is a `.cmd` file, a few lines of batch script that start Node on the real
// program. Windows will not start a `.cmd` directly, and sending arguments through the
// command interpreter is where quoting goes wrong, so the script is read and the program it
// names is started instead. Only a `.cmd` in some other shape goes through the interpreter.

import { existsSync, readFileSync } from 'node:fs'
import { win32 } from 'node:path'

// Everything here is about Windows paths, whatever computer the code happens to run on.
const { delimiter, dirname, extname, isAbsolute, join, sep } = win32

export interface Launch {
  file: string
  args: string[]
  /** True when `args` is already one finished command line that must not be quoted again. */
  verbatim?: boolean
}

export interface LaunchDeps {
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  exists: (path: string) => boolean
  read: (path: string) => string
}

const real: LaunchDeps = {
  platform: process.platform,
  env: process.env,
  exists: existsSync,
  read: (path) => readFileSync(path, 'utf8')
}

/** Tried in this order, so a real program is preferred to a script of the same name. */
const EXTENSIONS = ['.exe', '.com', '.cmd', '.bat']

function envValue(env: LaunchDeps['env'], name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase())
  return key ? env[key] : undefined
}

/** Finds the file a command name means, as the command interpreter would. */
export function findOnPath(command: string, deps: LaunchDeps = real): string | null {
  const hasFolder = command.includes('/') || command.includes(sep) || isAbsolute(command)
  const folders = hasFolder
    ? ['']
    : (envValue(deps.env, 'PATH') ?? '').split(delimiter).filter(Boolean)
  const names = extname(command) ? [command] : EXTENSIONS.map((ext) => command + ext)
  for (const folder of folders) {
    for (const name of names) {
      const path = folder ? join(folder, name) : name
      if (deps.exists(path)) return path
    }
  }
  return null
}

/**
 * Reads the program an npm-style `.cmd` file starts: the quoted path beginning with the
 * script's own folder (`%~dp0` or `%dp0%`) that is followed by `%*`, "all my arguments".
 */
export function shimTarget(shimPath: string, text: string): string | null {
  const match = /"%(?:~dp0|dp0%)\\?([^"]+)"\s+%\*/i.exec(text)
  return match ? join(dirname(shimPath), match[1]) : null
}

const META = /([()\][%!^"`<>&|;, *?])/g

/** Quotes one argument for a `.cmd` file run by the command interpreter. */
export function quoteForCmd(arg: string): string {
  const quoted = `"${arg
    // A backslash only needs doubling where it comes before a quote, or at the end.
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\*)$/, '$1$1')}"`
  // Once for the interpreter itself, and once more because a .cmd file reads its line again.
  return quoted.replace(META, '^$1').replace(META, '^$1')
}

/** How to start `command` with `args`. Off Windows, and for a program not found, it is unchanged. */
export function resolveLaunch(command: string, args: string[], deps: LaunchDeps = real): Launch {
  if (deps.platform !== 'win32') return { file: command, args }
  const found = findOnPath(command, deps)
  if (!found) return { file: command, args }
  const ext = extname(found).toLowerCase()
  if (ext !== '.cmd' && ext !== '.bat') return { file: found, args }

  let target: string | null = null
  try {
    target = shimTarget(found, deps.read(found))
  } catch {
    // Unreadable: fall through to the interpreter.
  }
  if (target && deps.exists(target)) {
    if (/\.(?:exe|com)$/i.test(target)) return { file: target, args }
    if (/\.[cm]?js$/i.test(target)) {
      // npm puts its own node.exe beside the script only when asked to; otherwise the one on the PATH.
      const bundled = join(dirname(found), 'node.exe')
      return { file: deps.exists(bundled) ? bundled : 'node', args: [target, ...args] }
    }
  }

  if (args.some((arg) => /[\r\n]/.test(arg))) {
    throw new Error(
      `"${command}" is a script (${found}) that cannot be given text of more than one line. Set the path to its real program in Settings.`
    )
  }
  const line = [found.replace(META, '^$1'), ...args.map(quoteForCmd)].join(' ')
  return {
    file: envValue(deps.env, 'ComSpec') ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    verbatim: true
  }
}
