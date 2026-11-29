import { useEffect, useMemo, useState } from 'react'
import type { GameSummary } from '@shared/types'
import { dateTime, money, scoreWord } from '../lib/format'

const HOW: Record<string, string> = {
  checkmate: 'Checkmate',
  stalemate: 'Stalemate',
  'insufficient-material': 'Insufficient material',
  'fifty-move-rule': 'Fifty-move rule',
  'threefold-repetition': 'Repetition',
  'move-cap': 'Move cap',
  'illegal-move-forfeit': 'Illegal move',
  'king-captured': 'King captured',
  'admin-decision': 'Your decision',
  aborted: 'Aborted',
  error: 'Error',
  unknown: ''
}

/** How many rows are drawn before "Show more" is needed. */
const PAGE = 200

export function Library(props: { onOpen: (id: string) => void }): React.JSX.Element {
  const [games, setGames] = useState<GameSummary[] | null>(null)
  const [filter, setFilter] = useState('')
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  // Every game is found by the search; only so many rows are drawn at once.
  const [showing, setShowing] = useState(PAGE)

  const load = (): void => {
    window.api.listGames().then(setGames)
  }
  useEffect(load, [])

  const shown = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
    return (games ?? []).filter((game) => {
      const text = `${game.whiteLabel} ${game.blackLabel} ${game.opening ?? ''}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
  }, [games, filter])

  const bringIn = async (): Promise<void> => {
    setMessage(null)
    const outcome = await window.api.importPgn()
    if (!outcome.ok) return setMessage({ text: outcome.error, bad: true })
    if (outcome.value > 0) {
      setMessage({
        text: `Added ${outcome.value} game${outcome.value === 1 ? '' : 's'} from the file.`,
        bad: false
      })
      load()
    }
  }

  return (
    <div className="library">
      <div className="library-tools">
        <input
          type="search"
          placeholder="Find a player or an opening"
          aria-label="Find a player or an opening"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            setShowing(PAGE)
          }}
        />
        <span className="controls-gap" />
        <button onClick={bringIn}>Bring in a PGN file…</button>
      </div>
      {message && (
        <p
          className={message.bad ? 'library-message library-bad' : 'library-message'}
          role="status"
        >
          {message.text}
        </p>
      )}

      {games === null ? (
        <p className="empty">Reading the library.</p>
      ) : games.length === 0 ? (
        <p className="empty">No games yet. Play one and it is kept here, ready to replay.</p>
      ) : shown.length === 0 ? (
        <p className="empty">No game matches “{filter}”.</p>
      ) : (
        <table className="library-table">
          <thead>
            <tr>
              <th scope="col">Played</th>
              <th scope="col">White</th>
              <th scope="col">Black</th>
              <th scope="col">Result</th>
              <th scope="col" className="number">
                Moves
              </th>
              <th scope="col">Ended by</th>
              <th scope="col" className="number">
                Cost
              </th>
              <th scope="col">Rated</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, showing).map((game) => {
              const live = game.status !== 'finished' && game.status !== 'interrupted'
              return (
                <tr key={game.id} onClick={() => props.onOpen(game.id)}>
                  <td>
                    <button className="link" onClick={() => props.onOpen(game.id)}>
                      {dateTime(game.createdAt)}
                    </button>
                  </td>
                  <td data-won={game.result === '1-0' || undefined}>{game.whiteLabel}</td>
                  <td data-won={game.result === '0-1' || undefined}>{game.blackLabel}</td>
                  <td className="library-result">{live ? 'In play' : scoreWord(game.result)}</td>
                  <td className="number">{Math.ceil(game.plies / 2)}</td>
                  <td>{game.termination ? HOW[game.termination] : ''}</td>
                  <td className="number">{game.costUsd > 0 ? money(game.costUsd) : ''}</td>
                  <td>{game.rated ? 'Yes' : 'No'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {games !== null && shown.length > showing && (
        <p className="library-more">
          Showing {showing} of {shown.length} games.{' '}
          <button onClick={() => setShowing(showing + PAGE)}>Show {PAGE} more</button>
        </p>
      )}
    </div>
  )
}
