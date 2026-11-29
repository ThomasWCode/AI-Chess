import {
  colorName,
  isLlmRoute,
  seatDetail,
  seatLevel,
  seatLevelShort,
  seatRoute,
  seatTitle,
  type Color,
  type GameSnapshot,
  type Piece,
  type SeatState
} from '@shared/types'
import { useNow } from '../lib/hooks'
import { clock, seatCost, tokens, turnWords } from '../lib/format'

const GLYPHS: Record<Piece, string> = { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟︎' }

const PIECE_WORDS: Record<Piece, string> = {
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
  p: 'pawn'
}

export function SeatPlate(props: {
  color: Color
  seat: SeatState
  game: GameSnapshot
  /** The average accuracy of this side's moves, when the engine's view is being shown. */
  accuracy?: number
  /** Opens a conversation with this seat; absent for a seat that cannot be talked to. */
  onTalk?: () => void
  /** Opens everything said to and by this seat; absent for a seat with nothing kept. */
  onConversation?: () => void
  /** Asks a seat that plays blind where it thinks the pieces are; absent for any other. */
  onRecall?: () => void
  /** Why it cannot be asked now, or null when it can. */
  noRecall?: string | null
  /** The pieces this side has taken, and how many points it is ahead by, if it is. */
  taken: Piece[]
  lead: number
}): React.JSX.Element {
  const { color, seat, game } = props
  const thinking = game.thinking?.color === color ? game.thinking : undefined
  const now = useNow(Boolean(thinking))
  const elapsed = seat.thinkingMs + (thinking ? Math.max(0, now - thinking.since) : 0)
  const toMove = game.turn === color && game.status !== 'finished' && game.status !== 'interrupted'
  const cost = seatCost(seat)
  const won = (game.result === '1-0' && color === 'w') || (game.result === '0-1' && color === 'b')
  const person = seat.spec.route === 'human'
  const doing =
    thinking && !person
      ? ', thinking'
      : toMove
        ? turnWords(game, color) === 'Your move'
          ? ', your move'
          : ', to move'
        : ''

  const facts: { name: string; value: string; bad?: boolean }[] = []
  if (cost) facts.push({ name: 'Cost', value: cost })
  if (seat.usage) facts.push({ name: 'Tokens', value: tokens(seat.usage) })
  if (props.accuracy !== undefined) {
    facts.push({ name: 'Accuracy', value: `${Math.round(props.accuracy)}%` })
  }
  if (isLlmRoute(seat.spec.route)) {
    facts.push({
      name: 'Illegal answers',
      value: String(seat.illegalAttempts),
      bad: seat.illegalAttempts > 0
    })
  }
  // In a short window the plate is one line, and this is where the rest of it goes.
  const summary = [seatDetail(seat.spec), ...facts.map((fact) => `${fact.name}: ${fact.value}`)]
    .filter(Boolean)
    .join('\n')

  return (
    <section
      className={`plate plate-${color}`}
      data-to-move={toMove || undefined}
      title={summary || undefined}
    >
      <div className="plate-main">
        <span className="plate-side" aria-hidden="true" />
        <div className="plate-who">
          <h2 title={seat.label}>
            <span className="plate-name">{seatTitle(seat.spec)}</span>
            {seatLevel(seat.spec) && (
              <span className="plate-level" title={seatLevel(seat.spec)}>
                {seatLevelShort(seat.spec)}
              </span>
            )}
          </h2>
          <p>
            {colorName(color)}
            {doing}
            {won ? ', winner' : ''}
          </p>
          {seatRoute(seat.spec) && <p className="plate-setup">{seatRoute(seat.spec)}</p>}
        </div>
        <div className="plate-clock" title="Time spent thinking so far">
          {clock(elapsed)}
          {thinking && <small title="Time spent on this move">{clock(now - thinking.since)}</small>}
        </div>
        {props.onTalk && (
          <button className="plate-talk" onClick={props.onTalk}>
            Talk
          </button>
        )}
      </div>
      {(props.taken.length > 0 || props.lead > 0) && (
        <p
          className="plate-taken"
          aria-label={`Taken: ${props.taken.map((piece) => PIECE_WORDS[piece]).join(', ') || 'nothing'}${
            props.lead > 0 ? `. Ahead by ${props.lead}` : ''
          }`}
        >
          <span aria-hidden="true" data-of={color === 'w' ? 'b' : 'w'}>
            {props.taken.map((piece) => GLYPHS[piece]).join('')}
          </span>
          {props.lead > 0 && <span aria-hidden="true">+{props.lead}</span>}
        </p>
      )}
      {facts.length > 0 && (
        <dl className="plate-facts">
          {facts.map((fact) => (
            <div key={fact.name}>
              <dt>{fact.name}</dt>
              <dd data-bad={fact.bad || undefined}>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {props.onConversation && (
        <button className="link plate-said" onClick={props.onConversation}>
          Whole conversation
        </button>
      )}
      {props.onRecall && (
        <button
          className="link plate-said"
          disabled={Boolean(props.noRecall)}
          title={
            props.noRecall ??
            'Asked aside, of a copy of its conversation: the game never sees it. It costs one call.'
          }
          onClick={props.onRecall}
        >
          Ask where it thinks the pieces are
        </button>
      )}
    </section>
  )
}
