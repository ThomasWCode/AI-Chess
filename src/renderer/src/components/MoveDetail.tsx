import { moveNumberOf, type GameSnapshot, type MoveRecord } from '@shared/types'
import { duration } from '../lib/format'
import { Verdict, type OnLine } from './Eval'

/** The move on show in a line or two, under the moves. */
export function MoveDetail(props: {
  move: MoveRecord
  game: GameSnapshot
  verdict: boolean
  onLine?: OnLine
}): React.JSX.Element {
  const { move, game } = props
  const seat = move.color === 'w' ? game.white : game.black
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
          {move.durationMs !== undefined && move.source === 'player'
            ? `, ${duration(move.durationMs)}`
            : ''}
        </span>
      </h3>
      {!move.legal && <p className="detail-flag">Not a legal move. You let it stand.</p>}
      {props.verdict && <Verdict move={move} onLine={props.onLine} />}
      {move.comment && <p className="detail-comment">“{move.comment}”</p>}
    </section>
  )
}
