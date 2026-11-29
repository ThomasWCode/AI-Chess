import type { MoveRecord } from '@shared/types'
import { evalLabel } from '../lib/format'

/** A bar beside the board: how much of it is light is White's chance of winning. */
export function EvalBar(props: {
  /** White's chance of winning, 0 to 100; undefined when the engine has not looked yet. */
  win: number | undefined
  label: string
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
      role="img"
      aria-label={
        known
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
  const judged = moves.filter((m) => m.eval)
  if (judged.length < 2) return null

  const width = 100
  const height = 36
  const x = (ply: number): number =>
    moves.length === 1 ? 0 : ((ply - 1) / (moves.length - 1)) * width
  const y = (win: number): number => height - (win / 100) * height
  const line = judged.map((m) => `${x(m.ply).toFixed(2)},${y(m.eval!.win).toFixed(2)}`).join(' ')
  const area = `0,${height} ${line} ${width},${height}`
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
      <rect className="evalgraph-black" width={width} height={height} />
      <polygon className="evalgraph-white" points={area} />
      <line className="evalgraph-even" x1="0" x2={width} y1={height / 2} y2={height / 2} />
      {moves
        .filter((m) => m.eval?.class === 'blunder' || m.eval?.class === 'mistake')
        .map((m) => (
          <circle
            key={m.ply}
            className={`evalgraph-mark evalgraph-${m.eval!.class}`}
            cx={x(m.ply)}
            cy={y(m.eval!.win)}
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
  return (
    <p className="detail-verdict" data-class={e.class}>
      <strong>{evalLabel(e)}</strong>
      {e.class && <span> {words[e.class]}.</span>}
      {e.class && e.class !== 'best' && differs && <span> The engine preferred {e.bestSan}.</span>}
      {e.winLoss !== undefined && e.winLoss >= 1 && (
        <span> It gave up {Math.round(e.winLoss)} points of winning chance.</span>
      )}
    </p>
  )
}
