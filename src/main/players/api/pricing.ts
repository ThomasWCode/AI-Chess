// What a call costs. Prices are per million tokens in US dollars, and change: these are the
// defaults, and Settings can override any of them.

export interface Price {
  input: number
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

/**
 * Anthropic: the published first-party rates as of 3 Nov 2026. Cache reads default to a tenth
 * of the input price and cache writes to 1.25 times it where no figure is given.
 * OpenAI: the standard rates on the pricing page as read on 28 Nov 2026. gpt-6.1-terra and
 * gpt-6-luna were listed only at their Flex rates, which are half of standard, so their
 * figures here are doubled from those. Other OpenAI models have no default: set them in Settings.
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
  { model: 'gpt-6-luna', price: { input: 0.1, output: 0.5, cachedInput: 0.01 } }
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
