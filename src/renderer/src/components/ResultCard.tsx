import { useEffect, useState } from 'react'
import { whyWords } from '@shared/display'
import type { RatingChange } from '@shared/stats'
import {
  colorName,
  gameAccuracy,
  isLlmRoute,
  moveNumberOf,
  seatTitle,
  type Color,
  type GameSnapshot,
  type MoveClass
} from '@shared/types'
import {
  classMark,
  duration,
  evalLabel,
  resultLine,
  scoreWord,
  seatCost,
  tokens,
  unratedReason
} from '../lib/format'

const MARKED: MoveClass[] = ['inaccuracy', 'mistake', 'blunder']

function ratingWords(change: { rating: number; deviation: number }): string {
  return `${Math.round(change.rating)} ± ${Math.round(change.deviation * 2)}`
}

/** How a game went, once it is over. */
export function ResultCard(props: {
  game: GameSnapshot
  /** Whether the engine's view is being shown. */
  marks: boolean
  onShow: (ply: number) => void
}): React.JSX.Element {
  const { game } = props
  const [change, setChange] = useState<RatingChange | null>(null)
  const unrated = unratedReason(game)
  const judged = game.moves.filter((move) => move.eval).length

  // Worked out again as the engine's verdicts come in would change nothing: ratings rest on
  // results alone.
  useEffect(() => {
    let stale = false
    window.api.getRatingChange(game.id).then((found) => {
      if (!stale) setChange(found)
    })
    return () => {
      stale = true
    }
  }, [game.id, game.status])

  const accuracy = gameAccuracy(game.moves)
  const took = (game.finishedAt ?? game.createdAt) - (game.startedAt ?? game.createdAt)
  const played = game.moves.filter((move) => move.source !== 'opening').length

  const side = (color: Color): { name: string; rows: [string, string][] } => {
    const seat = color === 'w' ? game.white : game.black
    const mine = game.moves.filter((move) => move.color === color && move.source === 'player')
    const rating = change?.[color === 'w' ? 'white' : 'black']
    const rows: [string, string][] = [['Thinking', duration(seat.thinkingMs)]]
    const cost = seatCost(seat)
    if (cost) rows.push(['Cost', cost])
    if (seat.usage) rows.push(['Tokens', tokens(seat.usage)])
    if (props.marks && judged) {
      if (accuracy[color] !== undefined) rows.push(['Accuracy', `${Math.round(accuracy[color])}%`])
      for (const kind of MARKED) {
        const many = mine.filter((move) => move.eval?.class === kind).length
        rows.push([
          `${classMark(kind)} ${kind === 'inaccuracy' ? 'Inaccuracies' : kind === 'mistake' ? 'Mistakes' : 'Blunders'}`,
          String(many)
        ])
      }
    }
    if (isLlmRoute(seat.spec.route)) rows.push(['Illegal answers', String(seat.illegalAttempts)])
    if (rating) {
      const by = Math.round(rating.after.rating) - Math.round(rating.before.rating)
      rows.push([
        'Rating',
        `${ratingWords(rating.before)} to ${ratingWords(rating.after)} (${by > 0 ? '+' : ''}${by})`
      ])
    }
    return { name: seatTitle(seat.spec), rows }
  }

  const marked = game.moves.filter(
    (move) => move.source === 'player' && move.eval?.class && MARKED.includes(move.eval.class)
  )

  return (
    <div className="result" tabIndex={0} role="region" aria-label="The result">
      <p className="result-line">
        {game.result && <strong>{scoreWord(game.result)}</strong>} {resultLine(game)}
      </p>
      <p className="result-facts">
        {played} half-move{played === 1 ? '' : 's'} in {duration(took)}.{' '}
        {unrated ? `Does not count for ratings. ${unrated}` : 'Counts for ratings.'}
      </p>
      <div className="result-sides">
        {(['w', 'b'] as Color[]).map((color) => {
          const { name, rows } = side(color)
          return (
            <section key={color}>
              <h3>
                {name} <span>{colorName(color)}</span>
              </h3>
              <dl>
                {rows.map(([title, value]) => (
                  <div key={title}>
                    <dt>{title}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )
        })}
      </div>
      {props.marks && marked.length > 0 && (
        <section className="result-marked">
          <h3>Marked moves</h3>
          <ol>
            {marked.map((move) => (
              <li key={move.ply}>
                <button className="sheet-move" onClick={() => props.onShow(move.ply)}>
                  {moveNumberOf(move)}
                  {move.color === 'w' ? '.' : '…'} {move.san}
                  <span className="sheet-mark" data-class={move.eval!.class}>
                    {classMark(move.eval!.class)}
                  </span>
                </button>{' '}
                {move.eval!.before &&
                  `${evalLabel(move.eval!.before)} to ${evalLabel(move.eval!)}. `}
                {whyWords(move.eval)}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}
