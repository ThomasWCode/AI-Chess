import { useEffect, useState } from 'react'
import {
  DEFAULT_MAX_PLIES,
  competitorLabel,
  type Route,
  type RouteStatus,
  type SeatSpec
} from '@shared/types'
import {
  isPaidSeat,
  standings,
  type SeriesConfig,
  type SeriesEstimate,
  type SeriesState
} from '@shared/series'
import { OPENINGS } from '@shared/openings'
import { useStored } from '../lib/hooks'
import { dateTime, money, scoreWord } from '../lib/format'
import { SeatPicker } from './Setup'

const SERIES_ROUTES: Route[] = [
  'claude-cli',
  'codex-cli',
  'anthropic-api',
  'openai-api',
  'stockfish',
  'random'
]

const STATUS_WORDS: Record<SeriesState['status'], string> = {
  running: 'Running',
  paused: 'Paused',
  finished: 'Finished',
  stopped: 'Stopped'
}

function progress(state: SeriesState): string {
  const done = state.games.filter((g) => g.status === 'done').length
  return `${done} of ${state.games.length}`
}

interface Draft {
  name: string
  competitors: SeatSpec[]
  gamesPerPairing: number
  illegalRetries: number
  commentary: boolean
  maxPlies: number
  budgetUsd: number
  /** Which openings the games start from: none, all of the set, or the ones picked. */
  openings?: 'none' | 'all' | 'picked'
  picked?: string[]
}

const FIRST_DRAFT: Draft = {
  name: '',
  competitors: [
    { route: 'claude-cli', infoLevel: 'board' },
    { route: 'codex-cli', infoLevel: 'board' }
  ],
  gamesPerPairing: 4,
  illegalRetries: 3,
  commentary: false,
  maxPlies: DEFAULT_MAX_PLIES,
  budgetUsd: 2
}

function toConfig(draft: Draft): SeriesConfig {
  const paid = draft.competitors.some(isPaidSeat)
  return {
    name: draft.name.trim(),
    competitors: draft.competitors,
    gamesPerPairing: draft.gamesPerPairing,
    illegalRetries: draft.illegalRetries,
    commentary: draft.commentary,
    maxPlies: draft.maxPlies,
    budgetUsd: paid ? draft.budgetUsd : undefined,
    openings:
      draft.openings === 'all'
        ? OPENINGS
        : draft.openings === 'picked'
          ? OPENINGS.filter((opening) => (draft.picked ?? []).includes(opening.name))
          : undefined
  }
}

function NewSeries(props: {
  status: RouteStatus | null
  onStarted: (id: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useStored<Draft>('series-draft', FIRST_DRAFT)
  const [estimate, setEstimate] = useState<SeriesEstimate | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [starting, setStarting] = useState(false)
  const set = (patch: Partial<Draft>): void => setDraft((previous) => ({ ...previous, ...patch }))
  const paid = draft.competitors.some(isPaidSeat)
  const which = draft.openings ?? 'none'
  const config = toConfig(draft)
  const configKey = JSON.stringify(config)

  // The count of games and the likely cost follow every change to the form.
  useEffect(() => {
    let stale = false
    window.api.estimateSeries(JSON.parse(configKey) as SeriesConfig).then((outcome) => {
      if (stale) return
      setEstimate(outcome.ok ? outcome.value : null)
      setReason(outcome.ok ? null : outcome.error)
    })
    return () => {
      stale = true
    }
  }, [configKey])

  const start = async (): Promise<void> => {
    setStarting(true)
    const outcome = await window.api.startSeries(config)
    setStarting(false)
    if (outcome.ok) props.onStarted(outcome.value)
    else setReason(outcome.error)
  }

  return (
    <form
      className="setup series-new"
      onSubmit={(e) => {
        e.preventDefault()
        void start()
      }}
    >
      <label className="field">
        <span>Name</span>
        <input
          value={draft.name}
          placeholder="What this series is testing"
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>

      <div className="series-seats">
        {draft.competitors.map((seat, index) => (
          <div key={index} className="series-seat">
            <SeatPicker
              side={`Competitor ${index + 1}`}
              seat={seat}
              status={props.status}
              routes={SERIES_ROUTES}
              onChange={(next) =>
                setDraft((previous) => ({
                  ...previous,
                  competitors: previous.competitors.map((s, i) => (i === index ? next : s))
                }))
              }
            />
            {draft.competitors.length > 2 && (
              <button
                type="button"
                onClick={() =>
                  set({ competitors: draft.competitors.filter((_, i) => i !== index) })
                }
              >
                Remove competitor {index + 1}
              </button>
            )}
          </div>
        ))}
      </div>
      <div>
        <button
          type="button"
          onClick={() => set({ competitors: [...draft.competitors, { route: 'random' }] })}
        >
          Add a competitor
        </button>
      </div>

      <fieldset className="setup-rules">
        <legend>The games</legend>
        <label className="choice">
          <span>
            Every pair plays{' '}
            <input
              type="number"
              className="inline-number"
              min={1}
              max={200}
              value={draft.gamesPerPairing}
              aria-label="Games each pair plays"
              onChange={(e) => set({ gamesPerPairing: Math.max(1, Number(e.target.value) || 1) })}
            />{' '}
            games, swapping colours each time
            <small>An even number gives each side White as often as Black.</small>
          </span>
        </label>
        <label className="choice">
          <span>
            After an illegal move, ask again up to{' '}
            <input
              type="number"
              className="inline-number"
              min={0}
              max={20}
              value={draft.illegalRetries}
              aria-label="Retries before a forfeit"
              onChange={(e) => set({ illegalRetries: Math.max(0, Number(e.target.value) || 0) })}
            />{' '}
            times, then forfeit
            <small>A series never stops to ask you about an illegal move.</small>
          </span>
        </label>
        <label className="choice">
          <span>
            Call a game a draw after{' '}
            <input
              type="number"
              className="inline-number"
              min={1}
              max={2000}
              value={draft.maxPlies}
              aria-label="Half-moves before a game is drawn"
              onChange={(e) => set({ maxPlies: Math.max(1, Number(e.target.value) || 1) })}
            />{' '}
            half-moves
          </span>
        </label>
        <label className="choice">
          <input
            type="checkbox"
            checked={draft.commentary}
            onChange={(e) => set({ commentary: e.target.checked })}
          />
          <span>Ask for a line of reasoning with each move</span>
        </label>
      </fieldset>

      <fieldset className="setup-rules start-from">
        <legend>Openings</legend>
        <label className="choice">
          <input
            type="radio"
            name="openings"
            checked={which === 'none'}
            onChange={() => set({ openings: 'none' })}
          />
          <span>
            None: every game from the usual starting position
            <small>Models tend to repeat the same first moves, so games can come out alike.</small>
          </span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="openings"
            checked={which === 'all'}
            onChange={() => set({ openings: 'all' })}
          />
          <span>
            The whole set of {OPENINGS.length}, in turn
            <small>
              Each opening is used for two rounds running, so each pair plays it from both sides.
            </small>
          </span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="openings"
            checked={which === 'picked'}
            onChange={() => set({ openings: 'picked' })}
          />
          <span>Only the ones ticked below</span>
        </label>
        {which === 'picked' && (
          <div className="opening-picks">
            {OPENINGS.map((opening) => (
              <label key={opening.name} className="choice">
                <input
                  type="checkbox"
                  checked={(draft.picked ?? []).includes(opening.name)}
                  onChange={(e) =>
                    set({
                      picked: e.target.checked
                        ? [...(draft.picked ?? []), opening.name]
                        : (draft.picked ?? []).filter((name) => name !== opening.name)
                    })
                  }
                />
                <span>{opening.name}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {paid && (
        <fieldset className="setup-rules series-cost">
          <legend>Spending</legend>
          <p>
            {estimate?.estimateUsd !== undefined
              ? `Likely cost: about ${money(estimate.estimateUsd)}, from ${estimate.basedOn} earlier game${estimate.basedOn === 1 ? '' : 's'} by these competitors.`
              : 'There are no earlier games by these competitors to estimate the cost from.'}
            {estimate && estimate.unknown.length > 0 && estimate.estimateUsd !== undefined
              ? ` Nothing is known yet for ${estimate.unknown.length} of them, so the real figure will be higher.`
              : ''}
          </p>
          <label className="choice">
            <span>
              Pause the series when it has spent ${' '}
              <input
                type="number"
                className="inline-number"
                min={0.01}
                step={0.01}
                value={draft.budgetUsd}
                aria-label="Spending cap in dollars"
                onChange={(e) => set({ budgetUsd: Math.max(0.01, Number(e.target.value) || 0.01) })}
              />
              <small>It waits there for you to raise the cap or stop.</small>
            </span>
          </label>
          <label className="choice">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>I understand this series makes paid API calls, up to that cap.</span>
          </label>
        </fieldset>
      )}

      {reason && (
        <p className="setup-error" role="alert">
          {reason}
        </p>
      )}

      <div className="setup-go">
        <button
          type="submit"
          className="primary"
          disabled={starting || !estimate || (paid && !agreed)}
        >
          {estimate
            ? `Start ${estimate.games} game${estimate.games === 1 ? '' : 's'}`
            : 'Start the series'}
        </button>
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function SeriesDetail(props: {
  state: SeriesState
  onBack: () => void
  onOpenGame: (gameId: string, playing: boolean) => void
}): React.JSX.Element {
  const { state } = props
  const [problem, setProblem] = useState<string | null>(null)
  const [newCap, setNewCap] = useState<number>(
    Math.max((state.config.budgetUsd ?? 0) * 2, Math.ceil(state.spentUsd) + 1)
  )
  const [confirmDelete, setConfirmDelete] = useState(false)
  const table = standings(state)
  const overCap =
    state.status === 'paused' &&
    state.config.budgetUsd !== undefined &&
    state.spentUsd >= state.config.budgetUsd

  const act = async (
    action: 'pause' | 'resume' | 'stop' | 'delete',
    budgetUsd?: number
  ): Promise<void> => {
    setProblem(null)
    const outcome = await window.api.seriesAction(state.id, action, budgetUsd)
    if (!outcome.ok) setProblem(outcome.error)
    else if (action === 'delete') props.onBack()
  }

  return (
    <div className="series-detail">
      <div className="series-status" data-status={state.status}>
        <h2>{state.config.name}</h2>
        <p>
          <strong>{STATUS_WORDS[state.status]}</strong> {progress(state)} games played
          {state.spentUsd > 0 ? `, ${money(state.spentUsd)} spent` : ''}
          {state.config.budgetUsd !== undefined ? ` of a ${money(state.config.budgetUsd)} cap` : ''}
        </p>
        {state.note && <p className="series-note">{state.note}</p>}
      </div>

      {problem && (
        <p className="game-problem" role="alert">
          {problem}
        </p>
      )}

      <div className="controls-row">
        <button onClick={props.onBack}>All series</button>
        {state.status === 'running' && (
          <button onClick={() => act('pause')} title="The game being played goes on to its end">
            Pause after this game
          </button>
        )}
        {state.status === 'paused' && !overCap && (
          <button className="primary" onClick={() => act('resume')}>
            Resume
          </button>
        )}
        {overCap && (
          <>
            <label className="series-cap">
              New cap $
              <input
                type="number"
                className="inline-number"
                min={0.01}
                step={0.01}
                value={newCap}
                onChange={(e) => setNewCap(Number(e.target.value) || 0)}
              />
            </label>
            <button className="primary" onClick={() => act('resume', newCap)}>
              Raise the cap and resume
            </button>
          </>
        )}
        {(state.status === 'running' || state.status === 'paused') && (
          <button className="danger" onClick={() => act('stop')}>
            Stop the series
          </button>
        )}
        <span className="controls-gap" />
        {(state.status === 'finished' || state.status === 'stopped') &&
          (confirmDelete ? (
            <>
              <button className="danger" onClick={() => act('delete')}>
                Delete the series, keep its games
              </button>
              <button onClick={() => setConfirmDelete(false)}>Keep it</button>
            </>
          ) : (
            <button onClick={() => setConfirmDelete(true)}>Delete…</button>
          ))}
      </div>

      <h2>Standings</h2>
      <table className="library-table series-table">
        <thead>
          <tr>
            <th scope="col">Competitor</th>
            <th scope="col" className="number">
              Points
            </th>
            <th scope="col" className="number">
              Played
            </th>
            <th scope="col" className="number">
              Won
            </th>
            <th scope="col" className="number">
              Drawn
            </th>
            <th scope="col" className="number">
              Lost
            </th>
          </tr>
        </thead>
        <tbody>
          {table.map((row) => (
            <tr key={row.key}>
              <td>{row.label}</td>
              <td className="number library-result">{row.points}</td>
              <td className="number">{row.played}</td>
              <td className="number">{row.won}</td>
              <td className="number">{row.drawn}</td>
              <td className="number">{row.lost}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Games</h2>
      <table className="library-table series-table">
        <thead>
          <tr>
            <th scope="col" className="number">
              Round
            </th>
            <th scope="col">White</th>
            <th scope="col">Black</th>
            <th scope="col">Result</th>
            <th scope="col" className="number">
              Cost
            </th>
            <th scope="col">Note</th>
          </tr>
        </thead>
        <tbody>
          {state.games.map((game) => {
            const openable = Boolean(game.gameId)
            return (
              <tr
                key={game.index}
                data-inert={!openable || undefined}
                onClick={() =>
                  game.gameId && props.onOpenGame(game.gameId, game.status === 'playing')
                }
              >
                <td className="number">{game.round}</td>
                <td data-won={game.result === '1-0' || undefined}>{competitorLabel(game.white)}</td>
                <td data-won={game.result === '0-1' || undefined}>{competitorLabel(game.black)}</td>
                <td className="library-result">
                  {game.status === 'playing'
                    ? 'Playing'
                    : game.status === 'pending'
                      ? 'To play'
                      : game.status === 'failed'
                        ? 'Not played'
                        : scoreWord(game.result)}
                </td>
                <td className="number">{game.costUsd ? money(game.costUsd) : ''}</td>
                <td>
                  {game.note ?? (game.status === 'done' && game.rated === false ? 'Not rated' : '')}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function Series(props: {
  status: RouteStatus | null
  onOpenGame: (gameId: string, playing: boolean) => void
}): React.JSX.Element {
  const [all, setAll] = useState<SeriesState[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    window.api.listSeries().then(setAll)
    return window.api.onSeriesUpdate((changed) => {
      setAll((current) => {
        const rest = (current ?? []).filter((s) => s.id !== changed.id)
        return [changed, ...rest].sort((a, b) => b.createdAt - a.createdAt)
      })
    })
  }, [])

  const reload = (): void => {
    window.api.listSeries().then(setAll)
  }

  if (creating) {
    return (
      <NewSeries
        status={props.status}
        onCancel={() => setCreating(false)}
        onStarted={(id) => {
          setCreating(false)
          setOpenId(id)
          reload()
        }}
      />
    )
  }

  const open = all?.find((s) => s.id === openId)
  if (open) {
    return (
      <SeriesDetail
        key={open.id}
        state={open}
        onOpenGame={props.onOpenGame}
        onBack={() => {
          setOpenId(null)
          reload()
        }}
      />
    )
  }

  return (
    <div className="library">
      <div className="library-tools">
        <button className="primary" onClick={() => setCreating(true)}>
          New series
        </button>
      </div>
      {all === null ? (
        <p className="empty">Reading the series.</p>
      ) : all.length === 0 ? (
        <p className="empty">
          No series yet. A series plays many games between two or more competitors without you
          watching, which is what makes a ranking mean something.
        </p>
      ) : (
        <table className="library-table">
          <thead>
            <tr>
              <th scope="col">Series</th>
              <th scope="col">Started</th>
              <th scope="col">Status</th>
              <th scope="col" className="number">
                Games
              </th>
              <th scope="col" className="number">
                Spent
              </th>
            </tr>
          </thead>
          <tbody>
            {all.map((state) => (
              <tr key={state.id} onClick={() => setOpenId(state.id)}>
                <td>
                  <button className="link" onClick={() => setOpenId(state.id)}>
                    {state.config.name}
                  </button>
                </td>
                <td>{dateTime(state.createdAt)}</td>
                <td>{STATUS_WORDS[state.status]}</td>
                <td className="number">{progress(state)}</td>
                <td className="number">{state.spentUsd > 0 ? money(state.spentUsd) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
