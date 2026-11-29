import { evalGraph, graphX, standing, whyWords } from '@shared/display'
import type { MoveRecord } from '@shared/types'
import { evalLabel } from '../lib/format'

/** A bar beside the board: how much of it is light is White's chance of winning. */
export function EvalBar(props: {
  /** White's chance of winning, 0 to 100; undefined when the engine has not looked yet. */
  win: number | undefined
  label: string
  /** Whether it is an earlier figure, kept until the engine has looked at this position. */
  held?: boolean
  /** How many half-moves ahead the engine has looked. */
  depth?: number
  /** Which side sits at the bottom of the board. */
  whiteAtBottom: boolean
}): React.JSX.Element {
  const win = props.win ?? 50
  const known = props.win !== undefined
  return (
    <div
      className="evalbar"
      data-flipped={!props.whiteAtBottom || undefined}
      data-unknown={!known || undefined}
      data-held={(known && props.held) || undefined}
      title={known && props.depth ? `${props.label}, ${props.depth} half-moves deep` : undefined}
      role="img"
      aria-label={
        known && !props.held
          ? `Engine evaluation ${props.label}: White's winning chance ${Math.round(win)} percent`
          : 'The engine has not looked at this position yet'
      }
    >
      <div className="evalbar-white" style={{ height: `${win}%` }} />
      <span className="evalbar-label" data-side={win >= 50 ? 'white' : 'black'}>
        {known ? props.label : ''}
      </span>
    </div>
  )
}

/** White's winning chance after every move, as a line. Click it to go to that move. */
export function EvalGraph(props: {
  moves: MoveRecord[]
  shown: number
  onShow: (ply: number) => void
}): React.JSX.Element | null {
  const { moves, shown, onShow } = props
  const width = 100
  const height = 36
  const graph = evalGraph(moves, width, height)
  if (graph.points.length < 2) return null

  const x = (ply: number): number => graphX(ply, moves.length, width)
  const current = moves[shown - 1]

  return (
    <svg
      className="evalgraph"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="White's winning chance through the game. Click to go to a move."
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        const share = (event.clientX - box.left) / box.width
        onShow(Math.max(1, Math.min(moves.length, Math.round(share * (moves.length - 1)) + 1)))
      }}
    >
      <rect className="evalgraph-none" width={width} height={height} />
      {graph.runs.map((run) => (
        <g key={run.from}>
          <rect
            className="evalgraph-black"
            x={run.from}
            width={run.to - run.from}
            height={height}
          />
          <polygon className="evalgraph-white" points={run.area} />
        </g>
      ))}
      <line className="evalgraph-even" x1="0" x2={width} y1={height / 2} y2={height / 2} />
      {graph.points
        .filter((p) => p.class === 'blunder' || p.class === 'mistake')
        .map((p) => (
          <circle
            key={p.ply}
            className={`evalgraph-mark evalgraph-${p.class}`}
            cx={p.x}
            cy={p.y}
            r="1.1"
          />
        ))}
      {current && <line className="evalgraph-now" x1={x(shown)} x2={x(shown)} y1="0" y2={height} />}
    </svg>
  )
}

/** A word for what the engine thought of a move, with the engine's own choice when it differs. */
export function Verdict(props: { move: MoveRecord }): React.JSX.Element | null {
  const e = props.move.eval
  if (!e) return null
  const words: Record<string, string> = {
    best: 'The engine’s first choice',
    good: 'A good move',
    inaccuracy: 'An inaccuracy',
    mistake: 'A mistake',
    blunder: 'A blunder'
  }
  const differs = e.bestSan && e.bestSan !== props.move.san
  const side = props.move.color
  const why = whyWords(e)
  const lost = Math.round(e.winLoss ?? 0)
  return (
    <div className="detail-verdict" data-class={e.class}>
      <p>
        <strong>{evalLabel(e)}</strong>
        {e.class && <span> {words[e.class]}.</span>}
        {e.class && e.class !== 'best' && differs && (
          <span> The engine preferred {e.bestSan}.</span>
        )}
        {e.winLoss !== undefined && e.winLoss >= 1 && (
          <span>
            {' '}
            It gave up {lost} point{lost === 1 ? '' : 's'} of winning chance
            {e.before &&
              `, from ${standing(e.before.win, side)} (${evalLabel(e.before)}) to ${standing(e.win, side)} (${evalLabel(e)})`}
            .
          </span>
        )}
      </p>
      {why && <p className="detail-why">{why}</p>}
    </div>
  )
}
