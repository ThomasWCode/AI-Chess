// The two API keys. They are read here and handed straight to their own SDK client:
// never written anywhere, never logged, never sent to the UI.

import { execFileSync } from 'node:child_process'

export const KEY_VARIABLES = {
  anthropic: 'AI_Chess_Claude_API_Key',
  openai: 'AI_Chess_Codex_API_Key'
} as const

export type KeyService = keyof typeof KEY_VARIABLES

/** Reads a saved Windows user variable, for when the app was started before the variable was set. */
function readSavedUserVariable(name: string): string | null {
  if (process.platform !== 'win32') return null
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    for (const line of out.split(/\r?\n/)) {
      const match = /^\s+(\S+)\s+REG_(?:EXPAND_)?SZ\s+(.*)$/.exec(line)
      if (match && match[1].toLowerCase() === name.toLowerCase()) return match[2].trim() || null
    }
  } catch {
    // The variable is not saved either.
  }
  return null
}

export interface KeySource {
  env: Record<string, string | undefined>
  saved: (name: string) => string | null
}

const defaultSource: KeySource = { env: process.env, saved: readSavedUserVariable }

export function readKey(service: KeyService, source: KeySource = defaultSource): string | null {
  const name = KEY_VARIABLES[service]
  // Windows variable names ignore case, but Node's copy on other platforms does not.
  const fromEnv =
    source.env[name] ??
    Object.entries(source.env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
  return fromEnv?.trim() || source.saved(name)
}

export function hasKey(service: KeyService, source: KeySource = defaultSource): boolean {
  return readKey(service, source) !== null
}
