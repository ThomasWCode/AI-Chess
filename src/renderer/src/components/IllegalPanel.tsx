import { useState } from 'react'
import { seatTitle, type GameAction, type GameSnapshot } from '@shared/types'
import { STOPS_COUNTING } from '../lib/format'

export type Act = (action: GameAction) => Promise<void>

export function IllegalPanel(props: {
  game: GameSnapshot
  byHand: boolean
  setByHand: (on: boolean) => void
  act: Act
}): React.JSX.Element | null {
  const [retries, setRetries] = useState(3)
  const pending = props.game.pendingIllegal
  if (!pending) return null
  const seat = pending.color === 'w' ? props.game.white : props.game.black
  const reading = pending.reading

  return (
    <section className="illegal" role="alert">
      <p className="illegal-who">{seatTitle(seat.spec)} gave an illegal move</p>
      <p className="illegal-move">{pending.moveText || 'No move in its reply'}</p>
      <p className="illegal-reading">
        {!pending.moveText
          ? 'The app could not find a move in what it wrote.'
          : reading
            ? `Read as ${reading.from} to ${reading.to}${reading.promotion ? `, promoting to ${reading.promotion.toUpperCase()}` : ''}. The arrow on the board shows it.`
            : 'The app cannot tell which piece it meant.'}
        {pending.attemptNumber > 1
          ? ` This is its illegal answer number ${pending.attemptNumber} this turn.`
          : ''}
      </p>
      {pending.reasoningSummary && (
        <details>
          <summary>Summary of its thinking</summary>
          <pre>{pending.reasoningSummary}</pre>
        </details>
      )}
      {pending.rawReply && pending.rawReply.trim() !== pending.moveText && (
        <details>
          <summary>Its full reply</summary>
          <pre>{pending.rawReply}</pre>
        </details>
      )}
      {props.byHand ? (
        <div className="illegal-hand">
          <p>Move a piece on the board to play it. Any piece can go to any square.</p>
          <button onClick={() => props.setByHand(false)}>Back to the choices</button>
        </div>
      ) : (
        <div className="illegal-choices">
          <button
            className="primary"
            onClick={() => props.act({ type: 'decide-illegal', decision: { action: 'retry' } })}
          >
            Ask again
          </button>
          <button
            disabled={!reading}
            title={
              reading
                ? STOPS_COUNTING
                : 'The app cannot tell which piece to move. Move it by hand instead.'
            }
            onClick={() => props.act({ type: 'decide-illegal', decision: { action: 'play' } })}
          >
            Play it anyway
          </button>
          <button title={STOPS_COUNTING} onClick={() => props.setByHand(true)}>
            Move it by hand
          </button>
          <button
            className="danger"
            onClick={() => props.act({ type: 'decide-illegal', decision: { action: 'forfeit' } })}
          >
            Forfeit
          </button>
        </div>
      )}
      {!props.byHand && (
        <div className="illegal-rule">
          <span>For the rest of the game: ask again up to</span>
          <input
            type="number"
            className="inline-number"
            min={0}
            max={50}
            value={retries}
            aria-label="Times to ask again"
            onChange={(e) => setRetries(Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
          />
          <span>times, then forfeit.</span>
          <button
            title="This answer is settled the same way. The game goes on counting for ratings."
            onClick={() =>
              props.act({ type: 'set-illegal-policy', policy: { mode: 'auto', retries } })
            }
          >
            Do that
          </button>
        </div>
      )}
    </section>
  )
}
