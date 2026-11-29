import { useEffect, useRef, useState } from 'react'
import { Chessground } from 'chessground'
import type { Api as BoardApi } from 'chessground/api'
import type { DrawShape } from 'chessground/draw'
import type { Key, Role } from 'chessground/types'
import type { Color, SquareMove } from '@shared/types'

export interface BoardArrow {
  from: string
  to: string
  /** `flag` for a move the rules refuse, `best` for the engine's choice. */
  kind: 'flag' | 'best'
}

export interface BoardProps {
  fen: string
  /** Which side sits at the bottom. */
  bottom: Color
  turn: Color
  lastMove?: [string, string]
  /** Whether the side to move is in check. */
  check?: boolean
  /**
   * Who may move pieces: `view` nobody, `legal` the side to move within the rules, `free`
   * any piece to any square (for a move made by hand against the rules).
   */
  mode: 'view' | 'legal' | 'free'
  destinations?: Record<string, string[]>
  arrows?: BoardArrow[]
  /** Squares a model has wrong, with the piece it believes is there, if any, as a FEN letter. */
  beliefs?: { square: string; believed: string | null }[]
  onMove?: (move: SquareMove) => void
}

const PROMOTIONS: { piece: NonNullable<SquareMove['promotion']>; name: string }[] = [
  { piece: 'q', name: 'Queen' },
  { piece: 'r', name: 'Rook' },
  { piece: 'b', name: 'Bishop' },
  { piece: 'n', name: 'Knight' }
]

const ROLES: Record<string, Role> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king'
}

const side = (color: Color): 'white' | 'black' => (color === 'w' ? 'white' : 'black')

export function Board(props: BoardProps): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const board = useRef<BoardApi | null>(null)
  const onMove = useRef(props.onMove)
  const [promoting, setPromoting] = useState<{ from: string; to: string } | null>(null)

  useEffect(() => {
    onMove.current = props.onMove
  })

  useEffect(() => {
    if (!host.current) return
    const api = Chessground(host.current, {
      coordinates: true,
      animation: { duration: 180 },
      premovable: { enabled: false },
      // Dragging with the right button draws an arrow of the admin's own; a click clears them.
      drawable: { enabled: true, visible: true, eraseOnClick: true },
      highlight: { lastMove: true, check: true }
    })
    board.current = api
    return () => {
      api.destroy()
      board.current = null
    }
  }, [])

  useEffect(() => {
    const api = board.current
    if (!api) return
    const shapes: DrawShape[] = (props.arrows ?? []).map((arrow) => ({
      orig: arrow.from as Key,
      dest: arrow.to as Key,
      brush: arrow.kind === 'flag' ? 'red' : 'green'
    }))
    for (const { square, believed } of props.beliefs ?? []) {
      if (!believed) continue
      // Drawn faintly, over whatever is really there.
      shapes.push({
        orig: square as Key,
        piece: {
          role: ROLES[believed.toLowerCase()],
          color: believed === believed.toLowerCase() ? 'black' : 'white',
          scale: 0.9
        }
      })
    }
    api.set({
      fen: props.fen,
      orientation: side(props.bottom),
      turnColor: side(props.turn),
      check: props.check ? side(props.turn) : false,
      lastMove: props.lastMove as Key[] | undefined,
      // The library's own read-only switch is never used: it decides whether to listen to the
      // mouse when the board is drawn, so a board drawn read-only stays deaf when it is later
      // opened for a move. Giving nobody the right to move does the same job.
      movable: {
        free: props.mode === 'free',
        color:
          props.mode === 'view' ? undefined : props.mode === 'free' ? 'both' : side(props.turn),
        dests:
          props.mode === 'legal'
            ? new Map(Object.entries(props.destinations ?? {}) as [Key, Key[]][])
            : undefined,
        showDests: props.mode === 'legal',
        events: {
          after: (from, to) => {
            const moved = api.state.pieces.get(to)
            const lastRank = to[1] === '8' || to[1] === '1'
            if (moved?.role === 'pawn' && lastRank) setPromoting({ from, to })
            else onMove.current?.({ from, to })
          }
        }
      },
      highlight: {
        custom: new Map(
          (props.beliefs ?? []).map(({ square }) => [square as Key, 'believed-wrong'])
        )
      },
      drawable: { autoShapes: shapes }
    })
  }, [
    props.fen,
    props.bottom,
    props.turn,
    props.check,
    props.lastMove,
    props.mode,
    props.destinations,
    props.arrows,
    props.beliefs
  ])

  return (
    <div className="board">
      <div ref={host} className="board-host" />
      {promoting && (
        <div className="board-promote" role="dialog" aria-label="Promote the pawn to">
          <p>Promote to</p>
          {PROMOTIONS.map(({ piece, name }) => (
            <button
              key={piece}
              onClick={() => {
                const move = { ...promoting, promotion: piece }
                setPromoting(null)
                onMove.current?.(move)
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
