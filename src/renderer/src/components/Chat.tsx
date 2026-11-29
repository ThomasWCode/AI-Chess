import { useEffect, useRef, useState } from 'react'
import { colorName, seatTitle, type ChatEntry, type Color, type GameSnapshot } from '@shared/types'

const READY_QUESTIONS = ['Why that move?', 'What is your plan?', 'Where are the pieces?']

/** A conversation with one of the models in a game. */
export function ChatPanel(props: {
  game: GameSnapshot
  color: Color
  /** The seats that can be talked to. */
  choices: Color[]
  onChoose: (color: Color) => void
}): React.JSX.Element {
  const { game, color } = props
  const seat = color === 'w' ? game.white : game.black
  const name = seatTitle(seat.spec)
  const [chosen, setMode] = useState<ChatEntry['mode']>('side')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const entries = game.chat.filter((entry) => entry.color === color)
  const over = game.status === 'finished' || game.status === 'interrupted'
  // Once the game is over nothing can be said into it, whatever was chosen while it ran.
  const mode: ChatEntry['mode'] = over ? 'side' : chosen

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [entries.length, sending])

  const send = async (text = draft): Promise<void> => {
    const message = text.trim()
    if (!message || sending) return
    setSending(true)
    setProblem(null)
    setDraft('')
    const outcome = await window.api.chat(game.id, color, message, mode)
    setSending(false)
    if (!outcome.ok) {
      setProblem(outcome.error)
      setDraft(message)
    }
  }

  return (
    <section className="chat" aria-label={`Conversation with ${name}`}>
      <header className="chat-head">
        <h2>Talking to {name}</h2>
        {props.choices.length > 1 && (
          <div className="chat-mode" role="radiogroup" aria-label="Who to talk to">
            {props.choices.map((choice) => (
              <label key={choice}>
                <input
                  type="radio"
                  checked={choice === color}
                  onChange={() => props.onChoose(choice)}
                />
                {colorName(choice)}
              </label>
            ))}
          </div>
        )}
      </header>

      <div className="chat-log">
        {entries.length === 0 && (
          <p className="chat-empty">
            Ask it anything: why it played a move, what it thinks the position is, what it plans.
          </p>
        )}
        {entries.map((entry, index) => (
          <div key={index} className="chat-line" data-from={entry.from} data-mode={entry.mode}>
            <p className="chat-who">
              {entry.from === 'admin' ? 'You' : name}
              {entry.mode === 'game' ? ', in the game' : ''}
            </p>
            <pre>{entry.text}</pre>
          </div>
        ))}
        {sending && <p className="chat-waiting">Waiting for its reply…</p>}
        <div ref={end} />
      </div>

      {problem && (
        <p className="game-problem" role="alert">
          {problem}
        </p>
      )}

      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <div className="chat-mode" role="radiogroup" aria-label="Where it is said">
          <label>
            <input type="radio" checked={mode === 'side'} onChange={() => setMode('side')} />
            Aside
          </label>
          <label title="The game stops counting for ratings.">
            <input
              type="radio"
              checked={mode === 'game'}
              disabled={over}
              onChange={() => setMode('game')}
            />
            In the game
          </label>
        </div>
        <p className="chat-mode-note" data-mode={mode}>
          {mode === 'side'
            ? 'A copy of its conversation. The game never sees it.'
            : 'It will remember this as it plays. The game stops counting for ratings.'}
        </p>
        <div className="chat-ready">
          {READY_QUESTIONS.map((question) => (
            <button
              key={question}
              type="button"
              disabled={sending}
              title={mode === 'side' ? 'Asks it now' : 'Puts it in the box, to send into the game'}
              // Into the game it is only written, not said: that stops the game counting.
              onClick={() => (mode === 'side' ? void send(question) : setDraft(question))}
            >
              {question}
            </button>
          ))}
        </div>
        <div className="chat-entry">
          <textarea
            value={draft}
            rows={2}
            placeholder={`Say something to ${name}`}
            aria-label={`Message to ${name}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
          />
          <button type="submit" className="primary" disabled={sending || !draft.trim()}>
            Send
          </button>
        </div>
      </form>
    </section>
  )
}
