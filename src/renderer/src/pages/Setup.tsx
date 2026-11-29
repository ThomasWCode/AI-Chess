import { useEffect, useState } from 'react'
import {
  DEFAULT_MAX_PLIES,
  INFO_LEVELS,
  asPlayed,
  isLlmRoute,
  routeName,
  type GameConfig,
  type InfoLevel,
  type ModelChoice,
  type Route,
  type RouteStatus,
  type SeatSpec
} from '@shared/types'
import { OPENINGS, findOpening } from '@shared/openings'
import { isPaidSeat } from '@shared/series'
import { useStored } from '../lib/hooks'

const ROUTES: Route[] = [
  'claude-cli',
  'codex-cli',
  'anthropic-api',
  'openai-api',
  'stockfish',
  'random',
  'human'
]

const ROUTE_NOTES: Record<Route, string> = {
  'claude-cli': 'Your Claude subscription, through the claude program.',
  'codex-cli': 'Your ChatGPT subscription, through the codex program.',
  'anthropic-api': 'Billed per token. The model sees only the game.',
  'openai-api': 'Billed per token. The model sees only the game.',
  stockfish: 'The chess engine, at a strength you choose.',
  random: 'Plays any legal move with equal chance.',
  human: 'You, moving the pieces on the board.'
}

const OTHER = '__other__'

export function SeatPicker(props: {
  side: string
  seat: SeatSpec
  status: RouteStatus | null
  /** The kinds of player on offer; all of them unless told otherwise. */
  routes?: Route[]
  onChange: (seat: SeatSpec) => void
}): React.JSX.Element {
  const { seat, onChange } = props
  const llm = isLlmRoute(seat.route)
  // The list is kept with the route it belongs to, so a list for another route reads as "loading".
  const [list, setList] = useState<{ route: Route; models: ModelChoice[]; note?: string } | null>(
    null
  )
  const [typing, setTyping] = useState(false)

  useEffect(() => {
    if (!llm) return
    let stale = false
    const route = seat.route
    window.api
      .listModels(route)
      .then((found) => {
        if (!stale) setList({ route, models: found.models, note: found.note })
      })
      .catch(() => {
        if (!stale) setList({ route, models: [], note: 'The list could not be read.' })
      })
    return () => {
      stale = true
    }
  }, [seat.route, llm])

  const loading = llm && list?.route !== seat.route
  const models = !loading && list ? list.models : []
  const note = !loading ? list?.note : undefined

  const known = models.find((m) => m.id === seat.model)
  const efforts = known?.efforts ?? []
  // Typed by hand when asked for, when the chosen model is not on the list, or when there is
  // no list to choose from.
  const custom =
    typing || (llm && !loading && (models.length === 0 || (Boolean(seat.model) && !known)))

  // Once the list is in, settle on a model and an effort it actually takes.
  useEffect(() => {
    if (!llm || loading || !models.length || typing) return
    if (!seat.model) {
      const first = models[0]
      onChange({ ...seat, model: first.id, effort: first.defaultEffort ?? first.efforts[0] })
    } else if (known && seat.effort && !known.efforts.includes(seat.effort)) {
      onChange({ ...seat, effort: known.defaultEffort ?? known.efforts[0] })
    } else if (known && !seat.effort && known.efforts.length) {
      onChange({ ...seat, effort: known.defaultEffort ?? known.efforts[0] })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [llm, loading, models, seat.model, seat.effort, typing])

  const eloMin = props.status?.engine.eloMin
  const eloMax = props.status?.engine.eloMax

  const missingKey =
    (seat.route === 'anthropic-api' && props.status && !props.status.anthropicKey) ||
    (seat.route === 'openai-api' && props.status && !props.status.openaiKey)

  return (
    <fieldset className="seat-picker">
      <legend>{props.side}</legend>

      <label className="field">
        <span>Player</span>
        <select
          value={seat.route}
          onChange={(e) => {
            const route = e.target.value as Route
            setTyping(false)
            onChange(
              isLlmRoute(route)
                ? { route, infoLevel: seat.infoLevel ?? 'board' }
                : route === 'human'
                  ? { route, name: 'You' }
                  : route === 'stockfish'
                    ? { route, elo: 1500, moveTimeMs: 300 }
                    : { route }
            )
          }}
        >
          {(props.routes ?? ROUTES).map((route) => (
            <option key={route} value={route}>
              {routeName(route)}
            </option>
          ))}
        </select>
        <small>{ROUTE_NOTES[seat.route]}</small>
      </label>

      {missingKey && (
        <p className="field-warn">No key for this route was found, so a game on it cannot start.</p>
      )}

      {llm && (
        <>
          <label className="field">
            <span>Model</span>
            {custom ? (
              <input
                value={seat.model ?? ''}
                placeholder="A model id"
                spellCheck={false}
                onChange={(e) => onChange({ ...seat, model: e.target.value.trim() })}
              />
            ) : (
              <select
                value={seat.model ?? ''}
                disabled={loading}
                onChange={(e) => {
                  if (e.target.value === OTHER) {
                    setTyping(true)
                    onChange({ ...seat, model: '', effort: undefined })
                    return
                  }
                  const model = models.find((m) => m.id === e.target.value)
                  onChange({
                    ...seat,
                    model: e.target.value,
                    effort: model?.efforts.includes(seat.effort ?? '')
                      ? seat.effort
                      : (model?.defaultEffort ?? model?.efforts[0])
                  })
                }}
              >
                {loading && <option value="">Reading the list…</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
                <option value={OTHER}>Another model…</option>
              </select>
            )}
            {custom && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  setTyping(false)
                  onChange({ ...seat, model: undefined, effort: undefined })
                }}
              >
                Choose from the list
              </button>
            )}
            {note && <small>{note}</small>}
          </label>

          <label className="field">
            <span>Effort</span>
            {custom ? (
              <input
                value={seat.effort ?? ''}
                placeholder="low, medium, high… or leave empty"
                spellCheck={false}
                onChange={(e) => onChange({ ...seat, effort: e.target.value.trim() || undefined })}
              />
            ) : efforts.length ? (
              <select
                value={seat.effort ?? ''}
                onChange={(e) => onChange({ ...seat, effort: e.target.value })}
              >
                {efforts.map((effort) => (
                  <option key={effort} value={effort}>
                    {effort}
                  </option>
                ))}
              </select>
            ) : (
              <small>This model has no effort setting.</small>
            )}
          </label>

          <label className="field">
            <span>What it is told</span>
            <select
              value={seat.infoLevel ?? 'board'}
              onChange={(e) => onChange({ ...seat, infoLevel: e.target.value as InfoLevel })}
            >
              {INFO_LEVELS.map((level) => (
                <option key={level.id} value={level.id}>
                  {level.name}
                </option>
              ))}
            </select>
            <small>{INFO_LEVELS.find((l) => l.id === (seat.infoLevel ?? 'board'))!.about}</small>
          </label>

          <label className="choice">
            <input
              type="checkbox"
              checked={seat.commentary ?? false}
              onChange={(e) => onChange({ ...seat, commentary: e.target.checked })}
            />
            <span>
              Ask for its reason with each move
              <small>
                It writes the reason first and then the move, so it may play differently. It is
                ranked apart from the same model without.
              </small>
            </span>
          </label>
        </>
      )}

      {seat.route === 'stockfish' && (
        <>
          {props.status && !props.status.engine.found && (
            <p className="field-warn">
              {props.status.engine.note ??
                'No chess engine was found, so a game with it cannot start.'}
            </p>
          )}
          <label className="choice">
            <input
              type="checkbox"
              checked={seat.elo === undefined}
              onChange={(e) =>
                onChange({ ...seat, elo: e.target.checked ? undefined : (eloMin ?? 1500) })
              }
            />
            <span>Full strength</span>
          </label>
          {seat.elo !== undefined && (
            <label className="field">
              <span>Strength (Elo)</span>
              <input
                type="number"
                min={eloMin}
                max={eloMax}
                step={10}
                value={seat.elo}
                onChange={(e) =>
                  onChange({ ...seat, elo: Number(e.target.value) || eloMin || 1500 })
                }
              />
              {eloMin !== undefined && eloMax !== undefined && (
                <small>
                  {props.status?.engine.name ?? 'The engine'} can be set from {eloMin} to {eloMax}.
                </small>
              )}
            </label>
          )}
          <label className="field">
            <span>Time per move (milliseconds)</span>
            <input
              type="number"
              min={50}
              max={60000}
              step={50}
              value={seat.moveTimeMs ?? 300}
              onChange={(e) =>
                onChange({ ...seat, moveTimeMs: Math.max(50, Number(e.target.value) || 300) })
              }
            />
          </label>
        </>
      )}

      {seat.route === 'human' && (
        <label className="field">
          <span>Name</span>
          <input
            value={seat.name ?? ''}
            onChange={(e) => onChange({ ...seat, name: e.target.value })}
          />
        </label>
      )}
    </fieldset>
  )
}

interface SetupChoices {
  white: SeatSpec
  black: SeatSpec
  illegal: 'ask' | 'auto'
  retries: number
  /** Kept by a version that settled it for both seats at once. */
  commentary?: boolean
  stepMode: boolean
  /** The least time a move takes, when fast players are slowed down. */
  paceMs?: number
  /** The spending cap, when there is one. */
  budgetUsd?: number
  maxPlies: number
  /** Where the game starts: the usual position, a named opening, or a position typed in. */
  start?: 'usual' | 'opening' | 'position'
  opening?: string
  fen?: string
}

const FIRST_CHOICES: SetupChoices = {
  white: { route: 'claude-cli', infoLevel: 'board' },
  black: { route: 'codex-cli', infoLevel: 'board' },
  illegal: 'ask',
  retries: 3,
  stepMode: false,
  maxPlies: DEFAULT_MAX_PLIES
}

export function Setup(props: { onStarted: (id: string) => void }): React.JSX.Element {
  const [stored, setChoices] = useStored<SetupChoices>('setup', FIRST_CHOICES)
  // Choices kept by a version that settled the reasons for both seats at once.
  const choices: SetupChoices = {
    ...stored,
    white: asPlayed(stored, stored.white),
    black: asPlayed(stored, stored.black)
  }
  const [status, setStatus] = useState<RouteStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    window.api.getRouteStatus().then(setStatus)
  }, [])

  const paid = [choices.white, choices.black].some(isPaidSeat)
  // What a model with no price costs cannot be counted towards a spending cap.
  const [unpriced, setUnpriced] = useState<string[]>([])
  const seats = JSON.stringify([choices.white, choices.black])
  useEffect(() => {
    let stale = false
    window.api.unpricedModels(JSON.parse(seats) as SeatSpec[]).then((found) => {
      if (!stale) setUnpriced(found)
    })
    return () => {
      stale = true
    }
  }, [seats])

  const startFrom = choices.start ?? 'usual'
  const set = (patch: Partial<SetupChoices>): void =>
    setChoices((previous) => ({ ...previous, ...patch }))

  const start = async (): Promise<void> => {
    setStarting(true)
    setError(null)
    const config: GameConfig = {
      white: choices.white,
      black: choices.black,
      illegalPolicy:
        choices.illegal === 'ask' ? { mode: 'ask' } : { mode: 'auto', retries: choices.retries },
      commentary: false,
      stepMode: choices.stepMode,
      ...(choices.paceMs ? { minMoveMs: choices.paceMs } : {}),
      ...(paid && choices.budgetUsd ? { budgetUsd: choices.budgetUsd } : {}),
      maxPlies: choices.maxPlies
    }
    if (startFrom === 'opening') {
      const opening = findOpening(choices.opening) ?? OPENINGS[0]
      config.openingName = opening.name
      config.openingMoves = opening.moves
    } else if (startFrom === 'position') {
      config.startFen = (choices.fen ?? '').trim()
    }
    const outcome = await window.api.startGame(config)
    setStarting(false)
    if (outcome.ok) props.onStarted(outcome.value)
    else setError(outcome.error)
  }

  return (
    <form
      className="setup"
      onSubmit={(e) => {
        e.preventDefault()
        void start()
      }}
    >
      <div className="setup-seats">
        <SeatPicker
          side="White"
          seat={choices.white}
          status={status}
          onChange={(white) => set({ white })}
        />
        <button
          type="button"
          className="setup-swap"
          title="Swap sides"
          onClick={() =>
            setChoices((previous) => ({
              ...previous,
              white: previous.black,
              black: previous.white
            }))
          }
        >
          Swap sides
        </button>
        <SeatPicker
          side="Black"
          seat={choices.black}
          status={status}
          onChange={(black) => set({ black })}
        />
      </div>

      <fieldset className="setup-rules">
        <legend>When a model gives an illegal move</legend>
        <label className="choice">
          <input
            type="radio"
            name="illegal"
            checked={choices.illegal === 'ask'}
            onChange={() => set({ illegal: 'ask' })}
          />
          <span>
            Pause and ask me
            <small>You choose: ask again, let the move stand, or forfeit.</small>
          </span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="illegal"
            checked={choices.illegal === 'auto'}
            onChange={() => set({ illegal: 'auto' })}
          />
          <span>
            Ask again by itself, up to{' '}
            <input
              type="number"
              className="inline-number"
              min={0}
              max={20}
              value={choices.retries}
              aria-label="Retries before a forfeit"
              onChange={(e) => set({ retries: Math.max(0, Number(e.target.value) || 0) })}
            />{' '}
            times, then forfeit
            <small>For a game you are not watching.</small>
          </span>
        </label>
      </fieldset>

      <fieldset className="setup-rules start-from">
        <legend>Where the game starts</legend>
        <label className="choice">
          <input
            type="radio"
            name="start"
            checked={startFrom === 'usual'}
            onChange={() => set({ start: 'usual' })}
          />
          <span>The usual starting position</span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="start"
            checked={startFrom === 'opening'}
            onChange={() => set({ start: 'opening', opening: choices.opening ?? OPENINGS[0].name })}
          />
          <span>
            After an opening
            <small>
              The opening&apos;s moves are played first; the players take over from there.
            </small>
          </span>
        </label>
        {startFrom === 'opening' && (
          <select
            aria-label="Opening"
            value={choices.opening ?? OPENINGS[0].name}
            onChange={(e) => set({ opening: e.target.value })}
          >
            {OPENINGS.map((opening) => (
              <option key={opening.name} value={opening.name}>
                {opening.name} ({opening.moves.join(' ')})
              </option>
            ))}
          </select>
        )}
        <label className="choice">
          <input
            type="radio"
            name="start"
            checked={startFrom === 'position'}
            onChange={() => set({ start: 'position' })}
          />
          <span>
            From a position
            <small>Given as FEN, the one-line way of writing a chess position.</small>
          </span>
        </label>
        {startFrom === 'position' && (
          <textarea
            rows={2}
            spellCheck={false}
            aria-label="Starting position as FEN"
            placeholder="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
            value={choices.fen ?? ''}
            onChange={(e) => set({ fen: e.target.value })}
          />
        )}
      </fieldset>

      <fieldset className="setup-rules">
        <legend>Options</legend>
        <label className="choice">
          <input
            type="checkbox"
            checked={choices.paceMs !== undefined}
            onChange={(e) => set({ paceMs: e.target.checked ? 800 : undefined })}
          />
          <span>
            Slow fast players down: at least{' '}
            <input
              type="number"
              className="inline-number"
              min={0.1}
              max={60}
              step={0.1}
              aria-label="Seconds a move takes at least"
              disabled={choices.paceMs === undefined}
              value={(choices.paceMs ?? 800) / 1000}
              onChange={(e) =>
                set({
                  paceMs: Math.min(60_000, Math.max(100, Math.round(Number(e.target.value) * 1000)))
                })
              }
            />{' '}
            seconds a move
            <small>
              A move that comes back sooner is held. It is not counted as thinking time.
            </small>
          </span>
        </label>
        {paid && (
          <label className="choice">
            <input
              type="checkbox"
              checked={choices.budgetUsd !== undefined}
              onChange={(e) => set({ budgetUsd: e.target.checked ? 0.5 : undefined })}
            />
            <span>
              Pause when it has spent ${' '}
              <input
                type="number"
                className="inline-number"
                min={0.01}
                step={0.01}
                aria-label="Spending cap in dollars"
                disabled={choices.budgetUsd === undefined}
                value={choices.budgetUsd ?? 0.5}
                onChange={(e) => set({ budgetUsd: Math.max(0.01, Number(e.target.value) || 0.01) })}
              />
              <small>
                It waits there for you to raise the cap, and goes on counting for ratings. The call
                that reaches the cap is still paid for.
              </small>
              {choices.budgetUsd !== undefined && unpriced.length > 0 && (
                <small className="field-warn">
                  {unpriced.join(' and ')} {unpriced.length > 1 ? 'have' : 'has'} no price in
                  Settings, so what {unpriced.length > 1 ? 'they cost' : 'it costs'} cannot be
                  counted towards the cap.
                </small>
              )}
            </span>
          </label>
        )}
        <label className="choice">
          <input
            type="checkbox"
            checked={choices.stepMode}
            onChange={(e) => set({ stepMode: e.target.checked })}
          />
          <span>
            Step mode
            <small>The game waits for you before every move.</small>
          </span>
        </label>
        <label className="choice">
          <span>
            Call it a draw after{' '}
            <input
              type="number"
              className="inline-number"
              min={1}
              max={2000}
              value={choices.maxPlies}
              aria-label="Half-moves before the game is drawn"
              onChange={(e) => set({ maxPlies: Math.max(1, Number(e.target.value) || 1) })}
            />{' '}
            half-moves
          </span>
        </label>
      </fieldset>

      {error && (
        <p className="setup-error" role="alert">
          The game could not start. {error}
        </p>
      )}

      <div className="setup-go">
        <button type="submit" className="primary" disabled={starting}>
          {starting ? 'Starting…' : 'Start game'}
        </button>
        {paid && <span className="setup-paid">An API seat is billed for every move.</span>}
      </div>
    </form>
  )
}
