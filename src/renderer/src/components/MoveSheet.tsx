import { useEffect, useRef } from 'react'
import { moveNumberOf, type MoveRecord } from '@shared/types'
import { classMark } from '../lib/format'

export function MoveSheet(props: {
  moves: MoveRecord[]
  shown: number
  onShow: (ply: number) => void
  /** Whether to show the engine's marks: ?! ? ?? */
  marks: boolean
}): React.JSX.Element {
  const { moves, shown, onShow } = props
  const sheet = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (shown === 0) sheet.current?.scrollTo({ top: 0 })
    else current.current?.scrollIntoView({ block: 'nearest' })
  }, [shown, moves.length])

  if (!moves.length) return <p className="sheet-empty">No moves yet.</p>

  const rows: { number: number; white?: MoveRecord; black?: MoveRecord }[] = []
  for (const move of moves) {
    const number = moveNumberOf(move)
    const row = rows[rows.length - 1]?.number === number ? rows[rows.length - 1] : undefined
    if (row) row[move.color === 'w' ? 'white' : 'black'] = move
    else rows.push({ number, [move.color === 'w' ? 'white' : 'black']: move })
  }

  const cell = (move: MoveRecord | undefined): React.JSX.Element => {
    if (!move) return <td />
    const marks: string[] = []
    if (!move.legal) marks.push('illegal move, let stand')
    if (move.source === 'admin') marks.push('played by you')
    if (move.source === 'opening') marks.push('opening')
    if (move.attempts.length)
      marks.push(
        `${move.attempts.length} illegal answer${move.attempts.length > 1 ? 's' : ''} first`
      )
    return (
      <td>
        <button
          className="sheet-move"
          aria-current={shown === move.ply || undefined}
          data-illegal={!move.legal || undefined}
          data-admin={move.source === 'admin' || undefined}
          data-opening={move.source === 'opening' || undefined}
          title={marks.join('; ') || undefined}
          onClick={() => onShow(move.ply)}
        >
          {move.san}
          {props.marks && classMark(move.eval?.class) && (
            <span className="sheet-mark" data-class={move.eval?.class}>
              {classMark(move.eval?.class)}
            </span>
          )}
          {move.attempts.length > 0 && <sup>{move.attempts.length}</sup>}
        </button>
      </td>
    )
  }

  return (
    <div className="sheet" role="region" aria-label="Moves" ref={sheet}>
      <table>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.number}
              ref={row.white?.ply === shown || row.black?.ply === shown ? current : undefined}
            >
              <th scope="row">{row.number}</th>
              {cell(row.white)}
              {cell(row.black)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
