// Ratings by the Glicko-2 system (Mark Glickman, 2012). Unlike plain Elo it keeps, beside
// each rating, how unsure that rating is, which matters here: most competitors will have
// played only a handful of games.

export interface Rating {
  /** On the familiar scale, where 1500 is the starting point. */
  rating: number
  /** The rating deviation: about 95% of the time the true strength is within two of these. */
  deviation: number
  volatility: number
  /** Fixed ratings never move: a known yardstick, such as an engine limited to a set strength. */
  fixed?: boolean
}

export const START_RATING: Rating = { rating: 1500, deviation: 350, volatility: 0.06 }

const SCALE = 173.7178
/** How much a volatility may change at once; Glickman suggests 0.3 to 1.2. */
const TAU = 0.5
const EPSILON = 0.000001

/** A rating that stands for a known strength and is never changed by results. */
export function fixedRating(rating: number): Rating {
  return { rating, deviation: 0, volatility: 0, fixed: true }
}

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI))
}

/** The chance the first player wins, counting a draw as half. */
export function expectedScore(player: Rating, opponent: Rating): number {
  const mu = (player.rating - 1500) / SCALE
  const muJ = (opponent.rating - 1500) / SCALE
  return 1 / (1 + Math.exp(-g(opponent.deviation / SCALE) * (mu - muJ)))
}

/**
 * A player's rating after one game. `score` is 1 for a win, 0.5 for a draw, 0 for a loss.
 * A fixed rating comes back unchanged.
 */
export function afterGame(player: Rating, opponent: Rating, score: number): Rating {
  if (player.fixed) return player
  const mu = (player.rating - 1500) / SCALE
  const phi = player.deviation / SCALE
  const sigma = player.volatility
  const muJ = (opponent.rating - 1500) / SCALE
  const gJ = g(opponent.deviation / SCALE)
  const expected = 1 / (1 + Math.exp(-gJ * (mu - muJ)))
  const variance = 1 / (gJ * gJ * expected * (1 - expected))
  const delta = variance * gJ * (score - expected)

  // The new volatility, by the iteration in step 5 of Glickman's paper.
  const a = Math.log(sigma * sigma)
  const f = (x: number): number => {
    const ex = Math.exp(x)
    const top = ex * (delta * delta - phi * phi - variance - ex)
    const bottom = 2 * (phi * phi + variance + ex) ** 2
    return top / bottom - (x - a) / (TAU * TAU)
  }
  let low = a
  let high: number
  if (delta * delta > phi * phi + variance) {
    high = Math.log(delta * delta - phi * phi - variance)
  } else {
    let k = 1
    while (f(a - k * TAU) < 0) k++
    high = a - k * TAU
  }
  let fLow = f(low)
  let fHigh = f(high)
  for (let i = 0; i < 100 && Math.abs(high - low) > EPSILON; i++) {
    const next = low + ((low - high) * fLow) / (fHigh - fLow)
    const fNext = f(next)
    if (fNext * fHigh <= 0) {
      low = high
      fLow = fHigh
    } else {
      fLow /= 2
    }
    high = next
    fHigh = fNext
  }
  const newSigma = Math.exp(low / 2)

  const phiStar = Math.sqrt(phi * phi + newSigma * newSigma)
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / variance)
  const newMu = mu + newPhi * newPhi * gJ * (score - expected)
  return {
    rating: newMu * SCALE + 1500,
    // A rating is never treated as surer than this, however many games are played.
    deviation: Math.max(30, Math.min(350, newPhi * SCALE)),
    volatility: newSigma
  }
}

export interface RatedGame {
  white: string
  black: string
  /** White's score: 1, 0.5 or 0. */
  whiteScore: number
}

/**
 * Everyone's rating after a list of games, taken in order. `fixed` gives the players whose
 * strength is known beforehand; everyone else starts level.
 */
export function rateAll(
  games: RatedGame[],
  fixed: Map<string, number> = new Map()
): Map<string, Rating> {
  const ratings = new Map<string, Rating>()
  const of = (key: string): Rating => {
    let rating = ratings.get(key)
    if (!rating) {
      const known = fixed.get(key)
      rating = known !== undefined ? fixedRating(known) : { ...START_RATING }
      ratings.set(key, rating)
    }
    return rating
  }
  for (const game of games) {
    // A competitor that played itself both won and lost: the game says nothing about its
    // strength, and rating it would only keep whichever side was worked out last.
    if (game.white === game.black) continue
    const white = of(game.white)
    const black = of(game.black)
    // Both are worked out from the ratings before the game, then both are replaced.
    ratings.set(game.white, afterGame(white, black, game.whiteScore))
    ratings.set(game.black, afterGame(black, white, 1 - game.whiteScore))
  }
  return ratings
}
