import { useEffect, useRef, useState } from 'react'
import {
  colorName,
  seatTitle,
  type Color,
  type GameSnapshot,
  type TranscriptEntry
} from '@shared/types'
import { entryTitle, transcriptText } from '../lib/transcript'
import { CopyButton } from './CopyButton'

function moveOf(entry: TranscriptEntry, game: GameSnapshot): string {
  if (entry.ply === undefined || entry.kind === 'system') return ''
  const start = Number(game.startFen.split(' ')[5]) || 1
  const offset = game.startFen.split(' ')[1] === 'b' ? 1 : 0
  const number = start + Math.floor((entry.ply + offset) / 2)
  return `Move ${number}`
}

/** Everything said to and by one model of a game, in order. */
export function ConversationDialog(props: {
  game: GameSnapshot
  color: Color
  onClose: () => void
}): React.JSX.Element {
  const { game, color } = props
  const seat = color === 'w' ? game.white : game.black
  const name = seatTitle(seat.spec)
  const dialog = useRef<HTMLDialogElement>(null)
  const [entries, setEntries] = useState<TranscriptEntry[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  // Read again as the game goes on, so what is open stays whole.
  useEffect(() => {
    let stale = false
    window.api.getTranscript(game.id).then((all) => {
      if (!stale) setEntries(all?.[color] ?? [])
    })
    return () => {
      stale = true
    }
  }, [game.id, color, game.moves.length, game.chat.length, game.status])

  const save = async (): Promise<void> => {
    setProblem(null)
    const outcome = await window.api.saveText(
      `${name} as ${colorName(color)}`,
      transcriptText(entries ?? [], name)
    )
    if (!outcome.ok) setProblem(outcome.error)
  }

  return (
    <dialog
      ref={dialog}
      className="talk"
      aria-labelledby="talk-title"
      onClose={props.onClose}
      // Escape closes it, and is not also the game's key.
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="talk-head">
        <h2 id="talk-title">
          The whole conversation with {name}, {colorName(color)}
        </h2>
        <CopyButton label="Copy all" text={() => transcriptText(entries ?? [], name)} />
        <button onClick={save} disabled={!entries?.length}>
          Save as text…
        </button>
        <form method="dialog">
          <button className="primary">Close</button>
        </form>
      </header>
      {problem && (
        <p className="game-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="talk-log" tabIndex={0} role="region" aria-label="The conversation">
        {entries === null && <p>Reading it.</p>}
        {entries?.length === 0 && <p>Nothing was said.</p>}
        {entries?.map((entry, index) => (
          <article key={index} className="talk-line" data-from={entry.from}>
            <h3>
              {entryTitle(entry, name)}
              <span>{moveOf(entry, game)}</span>
            </h3>
            <pre>{entry.text}</pre>
          </article>
        ))}
      </div>
    </dialog>
  )
}
