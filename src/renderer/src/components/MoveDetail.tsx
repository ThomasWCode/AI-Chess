import { moveNumberOf, type GameSnapshot, type MoveRecord } from '@shared/types'
import { duration, money, tokens } from '../lib/format'
import { Verdict } from './Eval'

export function MoveDetail(props: {
  move: MoveRecord
  game: GameSnapshot
  verdict: boolean
}): React.JSX.Element {
  const { move, game } = props
  const seat = move.color === 'w' ? game.white : game.black
  const facts: string[] = []
  if (move.durationMs !== undefined && move.source === 'player')
    facts.push(duration(move.durationMs))
  if (move.usage) facts.push(`tokens ${tokens(move.usage)}`)
  if (move.costUsd) facts.push(money(move.costUsd))

  return (
    <section className="detail">
      <h3>
        {moveNumberOf(move)}
        {move.color === 'w' ? '.' : '…'} {move.san}
        <span>
          {move.source === 'opening'
            ? 'from the opening'
            : move.source === 'admin'
              ? 'played by you'
              : `by ${seat.label}`}
        </span>
      </h3>
      {!move.legal && <p className="detail-flag">Not a legal move. You let it stand.</p>}
      {props.verdict && <Verdict move={move} />}
      {facts.length > 0 && <p className="detail-facts">{facts.join(', ')}</p>}
      {move.comment && <p className="detail-comment">“{move.comment}”</p>}
      {move.attempts.length > 0 && (
        <div className="detail-block">
          <h4>Illegal answers before it</h4>
          <ol>
            {move.attempts.map((attempt, index) => (
              <li key={index}>
                {attempt.moveText || 'No move in the reply'}
                {attempt.outcome === 'played-anyway' ? ' (let stand)' : ''}
                {attempt.reasoningSummary && (
                  <details>
                    <summary>Summary of its thinking</summary>
                    <pre>{attempt.reasoningSummary}</pre>
                  </details>
                )}
                {attempt.rawReply && attempt.rawReply.trim() !== `MOVE: ${attempt.moveText}` && (
                  <details>
                    <summary>Its full reply</summary>
                    <pre>{attempt.rawReply}</pre>
                  </details>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {move.reasoningSummary && (
        <details className="detail-block">
          <summary>Summary of its thinking</summary>
          <pre>{move.reasoningSummary}</pre>
        </details>
      )}
      {move.rawReply && move.rawReply.trim() !== `MOVE: ${move.san}` && (
        <details className="detail-block">
          <summary>Its full reply</summary>
          <pre>{move.rawReply}</pre>
        </details>
      )}
    </section>
  )
}
