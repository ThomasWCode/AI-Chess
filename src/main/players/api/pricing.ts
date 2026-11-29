// What a call costs. Prices are per million tokens in US dollars, and change: these are the
// defaults, and Settings can override any of them.

import type { Price, PriceRow } from '@shared/settings'

export type { Price, PriceRow }

/**
 * Anthropic: the published first-party rates as of 3 Nov 2026. Cache reads default to a tenth
 * of the input price and cache writes to 1.25 times it where no figure is given.
 * OpenAI: the standard rates in the pricing page's full table as read on 29 Nov 2026, for
 * requests of up to 272,000 input tokens (longer ones cost more, and a game of chess never
 * comes near that). A model listed with no cached rate has its cached input at the full input
 * price. gpt-5.6-sol's figure was marked as promotional until 30 Nov 2026.
 *
 * A model is priced by the longest row its id starts with, so a family's short id (gpt-5)
 * needs a row for each longer id beside it (gpt-5-mini, gpt-5.4): every text model on the
 * page has one.
 */
export const DEFAULT_PRICES: PriceRow[] = [
  { model: 'claude-fable-5-2', price: { input: 8, output: 40, cachedInput: 0.2 } },
  { model: 'claude-fable-5-1', price: { input: 10, output: 50, cachedInput: 0.25 } },
  { model: 'claude-fable-5', price: { input: 10, output: 50 } },
  { model: 'claude-opus-5-5', price: { input: 4, output: 20, cachedInput: 0.2 } },
  { model: 'claude-opus-5', price: { input: 5, output: 25 } },
  { model: 'claude-opus-4', price: { input: 5, output: 25 } },
  { model: 'claude-sonnet-5-5', price: { input: 2, output: 10, cachedInput: 0.1 } },
  { model: 'claude-sonnet-5', price: { input: 2, output: 10 } },
  { model: 'claude-sonnet-4-6', price: { input: 3, output: 15 } },
  { model: 'claude-haiku-5-5', price: { input: 0.1, output: 0.5 } },
  { model: 'claude-haiku-4-5', price: { input: 1, output: 5 } },
  { model: 'gpt-6.2-astra', price: { input: 8, output: 40, cachedInput: 0.4 } },
  { model: 'gpt-6.2-sol', price: { input: 2, output: 10, cachedInput: 0.1 } },
  { model: 'gpt-6.1-sol', price: { input: 2, output: 10, cachedInput: 0.1 } },
  { model: 'gpt-6.1-terra', price: { input: 1, output: 5, cachedInput: 0.05 } },
  { model: 'gpt-6-astra', price: { input: 10, output: 50, cachedInput: 1 } },
  { model: 'gpt-6-luna', price: { input: 0.1, output: 0.5, cachedInput: 0.01 } },
  { model: 'gpt-6-sol', price: { input: 2, output: 10, cachedInput: 0.2 } },
  { model: 'gpt-6-cyber', price: { input: 20, output: 100, cachedInput: 2 } },
  { model: 'gpt-6-rosalind', price: { input: 10, output: 50, cachedInput: 1 } },
  { model: 'gpt-5.6-sol', price: { input: 4, output: 20, cachedInput: 0.4 } },
  { model: 'gpt-5.6-terra', price: { input: 2, output: 12, cachedInput: 0.2 } },
  { model: 'gpt-5.6-luna', price: { input: 0.2, output: 1.2, cachedInput: 0.02 } },
  { model: 'gpt-5.6-cyber', price: { input: 12.5, output: 75, cachedInput: 1.25 } },
  { model: 'gpt-5.5', price: { input: 5, output: 30, cachedInput: 0.5 } },
  { model: 'gpt-5.5-pro', price: { input: 30, output: 180, cachedInput: 30 } },
  { model: 'gpt-5.5-cyber-preview', price: { input: 12.5, output: 75, cachedInput: 1.25 } },
  { model: 'gpt-5.4', price: { input: 2.5, output: 15, cachedInput: 0.25 } },
  { model: 'gpt-5.4-pro', price: { input: 30, output: 180, cachedInput: 30 } },
  { model: 'gpt-5.4-mini', price: { input: 0.75, output: 4.5, cachedInput: 0.075 } },
  { model: 'gpt-5.4-nano', price: { input: 0.2, output: 1.25, cachedInput: 0.02 } },
  { model: 'gpt-5.3-codex', price: { input: 1.75, output: 14, cachedInput: 0.175 } },
  { model: 'gpt-5.2', price: { input: 1.75, output: 14, cachedInput: 0.175 } },
  { model: 'gpt-5.2-pro', price: { input: 21, output: 168, cachedInput: 21 } },
  { model: 'gpt-5.1', price: { input: 1.25, output: 10, cachedInput: 0.125 } },
  { model: 'gpt-5', price: { input: 1.25, output: 10, cachedInput: 0.125 } },
  { model: 'gpt-5-pro', price: { input: 15, output: 120, cachedInput: 15 } },
  { model: 'gpt-5-mini', price: { input: 0.25, output: 2, cachedInput: 0.025 } },
  { model: 'gpt-5-nano', price: { input: 0.05, output: 0.4, cachedInput: 0.005 } },
  { model: 'gpt-4.1', price: { input: 2, output: 8, cachedInput: 0.5 } },
  { model: 'gpt-4.1-mini', price: { input: 0.4, output: 1.6, cachedInput: 0.1 } },
  { model: 'gpt-4o', price: { input: 2.5, output: 10, cachedInput: 1.25 } },
  { model: 'gpt-4o-mini', price: { input: 0.15, output: 0.6, cachedInput: 0.075 } },
  { model: 'o3', price: { input: 2, output: 8, cachedInput: 0.5 } },
  { model: 'o3-pro', price: { input: 20, output: 80, cachedInput: 20 } }
]

export function priceFor(model: string, rows: PriceRow[] = DEFAULT_PRICES): Price | null {
  let best: PriceRow | null = null
  for (const row of rows) {
    if (model.startsWith(row.model) && (!best || row.model.length > best.model.length)) best = row
  }
  return best ? best.price : null
}

export interface BilledTokens {
  /** Input tokens at the full rate. */
  input: number
  output: number
  cachedInput?: number
  cacheWrite?: number
}

/** The cost of one call, or undefined when the model has no price set. */
export function costOf(
  model: string,
  tokens: BilledTokens,
  rows: PriceRow[] = DEFAULT_PRICES
): number | undefined {
  const price = priceFor(model, rows)
  if (!price) return undefined
  const cachedRate = price.cachedInput ?? price.input * 0.1
  const writeRate = price.cacheWrite ?? price.input * 1.25
  return (
    (tokens.input * price.input +
      tokens.output * price.output +
      (tokens.cachedInput ?? 0) * cachedRate +
      (tokens.cacheWrite ?? 0) * writeRate) /
    1_000_000
  )
}
