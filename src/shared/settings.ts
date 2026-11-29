// What the admin can change in Settings.

export interface Price {
  /** Dollars per million input tokens. */
  input: number
  /** Dollars per million output tokens. */
  output: number
  /** Tokens read back from the prompt cache. */
  cachedInput?: number
  /** Tokens written to the prompt cache. */
  cacheWrite?: number
}

export interface PriceRow {
  /** A model id, or the start of one. The longest match wins. */
  model: string
  price: Price
}

export interface AppSettings {
  /** The claude program, when it is not on the PATH. Empty means "find it". */
  claudeCommand: string
  /** The codex program, when it is not on the PATH. Empty means "find it". */
  codexCommand: string
  /** Prices that replace or add to the built-in ones. */
  prices: PriceRow[]
  /** How long the engine looks at each position while a game is played, in milliseconds. */
  analysisMs: number
  /** How long it keeps looking at the position on the board, in seconds; 0 not to. */
  longLookSeconds: number
  /** Which sounds are made: none, only for what needs the admin, or for every move too. */
  sounds: SoundLevel
  /** Whether a notice is shown when the window is not in front and a game needs the admin. */
  notices: boolean
}

export type SoundLevel = 'off' | 'wants' | 'all'

export const DEFAULT_SETTINGS: AppSettings = {
  claudeCommand: '',
  codexCommand: '',
  prices: [],
  analysisMs: 400,
  longLookSeconds: 15,
  sounds: 'off',
  notices: false
}

/** Everything the Settings screen shows. */
export interface SettingsView {
  settings: AppSettings
  /** The built-in prices, shown so they can be checked against the providers' pages. */
  defaultPrices: PriceRow[]
}

/** The prices in force: the admin's own first, then the built-in ones they have not replaced. */
/**
 * How long the engine looks at each position when a game is analysed again: three times the
 * look a move gets while a game is played, and never less than 1.2 seconds.
 */
export function reanalysisMs(analysisMs: number): number {
  return Math.max(1200, analysisMs * 3)
}

export function effectivePrices(own: PriceRow[], builtIn: PriceRow[]): PriceRow[] {
  return [...own, ...builtIn.filter((row) => !own.some((mine) => mine.model === row.model))]
}

/** Tidies settings that came from a form or from storage: bad values fall back to the defaults. */
export function cleanSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const prices: PriceRow[] = []
  for (const row of raw?.prices ?? []) {
    const model = String(row?.model ?? '').trim()
    const input = Number(row?.price?.input)
    const output = Number(row?.price?.output)
    if (!model || !(input >= 0) || !(output >= 0)) continue
    const cached = Number(row.price.cachedInput)
    prices.push({
      model,
      price: {
        input,
        output,
        ...(row.price.cachedInput !== undefined && cached >= 0 ? { cachedInput: cached } : {})
      }
    })
  }
  const analysisMs = Number(raw?.analysisMs)
  const longLook = Number(raw?.longLookSeconds ?? DEFAULT_SETTINGS.longLookSeconds)
  return {
    claudeCommand: String(raw?.claudeCommand ?? '').trim(),
    codexCommand: String(raw?.codexCommand ?? '').trim(),
    prices,
    analysisMs:
      analysisMs >= 50 && analysisMs <= 60_000
        ? Math.round(analysisMs)
        : DEFAULT_SETTINGS.analysisMs,
    longLookSeconds:
      longLook >= 0 && longLook <= 600 ? Math.round(longLook) : DEFAULT_SETTINGS.longLookSeconds,
    sounds: raw?.sounds === 'wants' || raw?.sounds === 'all' ? raw.sounds : 'off',
    notices: raw?.notices === true
  }
}
