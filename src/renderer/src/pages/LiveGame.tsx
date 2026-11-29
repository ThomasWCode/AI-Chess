import { useEffect, useMemo, useRef, useState } from 'react'
import { barView, whyNoTakeBack } from '@shared/display'
import {
  colorName,
  isLlmRoute,
  gameAccuracy,
  seatDetail,
  seatLevel,
  seatLevelShort,
  seatRoute,
  seatTitle,
  moveNumberOf,
  other,
  type Color,
  type GameAction,
  type GameSnapshot,
  type GameView,
  type MoveRecord,
  type SeatState,
  type SquareMove
} from '@shared/types'
import { Board, type BoardArrow } from '../components/Board'
import { ChatPanel } from '../components/Chat'
import { EvalBar, EvalGraph, Verdict } from '../components/Eval'
import { KeysDialog } from '../components/Keys'
import { Menu } from '../components/Menu'
import { useNow, useStored } from '../lib/hooks'
import {
  bentReason,
  classMark,
  clock,
  evalLabel,
  duration,
  money,
  resultLine,
  scoreWord,
  seatCost,
  tokens,
  unratedReason
} from '../lib/format'

type Act = (action: GameAction) => Promise<void>

const STOPS_COUNTING = 'The game stops counting for ratings.'

/** Whose turn a person is told it is: theirs, unless both seats are people. */
function turnWords(game: GameSnapshot, color: Color): string {
  const seat = color === 'w' ? game.white : game.black
  const opponent = color === 'w' ? game.black : game.white
  return seat.spec.route === 'human' && opponent.spec.route !== 'human'
    ? 'Your move'
    : `${colorName(color)} to move`
}

function SeatPlate(props: {
  color: Color
  seat: SeatState
  game: GameSnapshot
  /** The average accuracy of this side's moves, when the engine's view is being shown. */
  accuracy?: number
  /** Opens a conversation with this seat; absent for a seat that cannot be talked to. */
  onTalk?: () => void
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
        </div>
        {props.onTalk && (
          <button className="plate-talk" onClick={props.onTalk}>
            Talk
          </button>
        )}
      </div>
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
    </section>
  )
}

function MoveSheet(props: {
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

function MoveDetail(props: {
  move: MoveRecord
  game: GameSnapshot
  verdict: boolean
}): React.JSX.Element {
  const { move, game } = props
  const seat = move.color === 'w' ? game.white : game.black
  const facts: string[] = []
  if (move.durationMs !== undefined && move.source === 'player')
    facts.push(duration(move.durationMs))
  if (move.usage) facts.push(`tokens ${tokens(move.usage)}`)
  if (move.costUsd) facts.push(money(move.costUsd))

  return (
    <section className="detail">
      <h3>
        {moveNumberOf(move)}
        {move.color === 'w' ? '.' : '…'} {move.san}
        <span>
          {move.source === 'opening'
            ? 'from the opening'
            : move.source === 'admin'
              ? 'played by you'
              : `by ${seat.label}`}
        </span>
      </h3>
      {!move.legal && <p className="detail-flag">Not a legal move. You let it stand.</p>}
      {props.verdict && <Verdict move={move} />}
      {facts.length > 0 && <p className="detail-facts">{facts.join(', ')}</p>}
      {move.comment && <p className="detail-comment">“{move.comment}”</p>}
      {move.attempts.length > 0 && (
        <div className="detail-block">
          <h4>Illegal answers before it</h4>
          <ol>
            {move.attempts.map((attempt, index) => (
              <li key={index}>
                {attempt.moveText || 'No move in the reply'}
                {attempt.outcome === 'played-anyway' ? ' (let stand)' : ''}
                {attempt.reasoningSummary && (
                  <details>
                    <summary>Summary of its thinking</summary>
                    <pre>{attempt.reasoningSummary}</pre>
                  </details>
                )}
                {attempt.rawReply && attempt.rawReply.trim() !== `MOVE: ${attempt.moveText}` && (
                  <details>
                    <summary>Its full reply</summary>
                    <pre>{attempt.rawReply}</pre>
                  </details>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {move.reasoningSummary && (
        <details className="detail-block">
          <summary>Summary of its thinking</summary>
          <pre>{move.reasoningSummary}</pre>
        </details>
      )}
      {move.rawReply && move.rawReply.trim() !== `MOVE: ${move.san}` && (
        <details className="detail-block">
          <summary>Its full reply</summary>
          <pre>{move.rawReply}</pre>
        </details>
      )}
    </section>
  )
}

function IllegalPanel(props: {
  game: GameSnapshot
  byHand: boolean
  setByHand: (on: boolean) => void
  act: Act
}): React.JSX.Element | null {
  const pending = props.game.pendingIllegal
  if (!pending) return null
  const seat = pending.color === 'w' ? props.game.white : props.game.black
  const reading = pending.reading

  return (
    <section className="illegal" role="alert">
      <p className="illegal-who">{seatTitle(seat.spec)} gave an illegal move</p>
      <p className="illegal-move">{pending.moveText || 'No move in its reply'}</p>
      <p className="illegal-reading">
        {!pending.moveText
          ? 'The app could not find a move in what it wrote.'
          : reading
            ? `Read as ${reading.from} to ${reading.to}${reading.promotion ? `, promoting to ${reading.promotion.toUpperCase()}` : ''}. The arrow on the board shows it.`
            : 'The app cannot tell which piece it meant.'}
        {pending.attemptNumber > 1
          ? ` This is its illegal answer number ${pending.attemptNumber} this turn.`
          : ''}
      </p>
      {pending.reasoningSummary && (
        <details>
          <summary>Summary of its thinking</summary>
          <pre>{pending.reasoningSummary}</pre>
        </details>
      )}
      {pending.rawReply && pending.rawReply.trim() !== pending.moveText && (
        <details>
          <summary>Its full reply</summary>
          <pre>{pending.rawReply}</pre>
        </details>
      )}
      {props.byHand ? (
        <div className="illegal-hand">
          <p>Move a piece on the board to play it. Any piece can go to any square.</p>
          <button onClick={() => props.setByHand(false)}>Back to the choices</button>
        </div>
      ) : (
        <div className="illegal-choices">
          <button
            className="primary"
            onClick={() => props.act({ type: 'decide-illegal', decision: { action: 'retry' } })}
          >
            Ask again
          </button>
          <button
            disabled={!reading}
            title={
              reading
                ? STOPS_COUNTING
                : 'The app cannot tell which piece to move. Move it by hand instead.'
            }
            onClick={() => props.act({ type: 'decide-illegal', decision: { action: 'play' } })}
          >
            Play it anyway
          </button>
          <button title={STOPS_COUNTING} onClick={() => props.setByHand(true)}>
            Move it by hand
          </button>
          <button
            className="danger"
            onClick={() => props.act({ type: 'decide-illegal', decision: { action: 'forfeit' } })}
          >
            Forfeit
          </button>
        </div>
      )}
    </section>
  )
}

function statusLine(game: GameSnapshot, now: number): string {
  switch (game.status) {
    case 'ready':
      return 'Starting'
    case 'running': {
      const seat = game.turn === 'w' ? game.white : game.black
      return game.thinking && seat.spec.route !== 'human'
        ? `${colorName(game.thinking.color)} is thinking`
        : turnWords(game, game.turn)
    }
    case 'paused':
      return game.statusNote ?? 'Paused'
    case 'awaiting-illegal-decision':
      return 'Waiting for your decision on an illegal move'
    case 'waiting-for-limit':
      return `${game.statusNote ?? 'A usage limit was reached'}. Trying again ${
        game.resumesAt ? `in ${clock(game.resumesAt - now)}` : 'soon'
      }`
    case 'finished':
      return resultLine(game)
    case 'interrupted':
      return game.statusNote ?? resultLine(game)
  }
}

export function LiveGame(props: {
  view: GameView
  /** Where the game is being looked at: being played, or taken out of the library. */
  context: 'play' | 'library'
  /** Whether there is an engine to look at the game again. */
  engine: boolean
  onNewGame: () => void
  onRematch: (game: GameSnapshot) => void
  onBack?: () => void
}): React.JSX.Element {
  const { view } = props
  const game = view.game
  const over = game.status === 'finished' || game.status === 'interrupted'
  const [shown, setShown] = useState<number | null>(null)
  // Both hand-move modes belong to one moment of the game and lapse when it passes: forcing
  // to the move count it was switched on at, moving by hand to one illegal answer.
  const [forcingAt, setForcingAt] = useState<number | null>(null)
  const [byHandFor, setByHandFor] = useState<string | null>(null)
  const [flipped, setFlipped] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [showEval, setShowEval] = useStored('show-eval', true)
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [talkingTo, setTalkingTo] = useState<Color | null>(null)
  const now = useNow(game.status === 'waiting-for-limit')

  const pendingKey = game.pendingIllegal
    ? `${game.moves.length}:${game.pendingIllegal.attemptNumber}`
    : null
  const forcing = forcingAt === game.moves.length
  const byHand = pendingKey !== null && byHandFor === pendingKey
  const setForcing = (on: boolean): void => setForcingAt(on ? game.moves.length : null)
  const setByHand = (on: boolean): void => setByHandFor(on ? pendingKey : null)

  const act: Act = async (action) => {
    setProblem(null)
    const outcome = await window.api.gameAction(game.id, action)
    if (!outcome.ok) setProblem(outcome.error)
  }

  // Leaving step mode and resuming are two things to the game, and one to the person.
  const playOn = async (): Promise<void> => {
    await act({ type: 'set-step-mode', on: false })
    await act({ type: 'resume' })
  }

  const latest = game.moves.length
  const ply = shown !== null && shown <= latest ? shown : latest
  const atLatest = ply === latest
  const move = ply > 0 ? game.moves[ply - 1] : undefined
  const fen = move ? move.fenAfter : game.startFen
  const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w'

  const humanToMove =
    !over &&
    game.status === 'running' &&
    (game.turn === 'w' ? game.white : game.black).spec.route === 'human'
  const handMode = atLatest && !over && (forcing || byHand)
  const mode = !atLatest || over ? 'view' : handMode ? 'free' : humanToMove ? 'legal' : 'view'

  const arrows = useMemo<BoardArrow[]>(() => {
    const reading = game.pendingIllegal?.reading
    return atLatest && reading ? [{ from: reading.from, to: reading.to, kind: 'flag' }] : []
  }, [game.pendingIllegal, atLatest])
  const lastMove = useMemo<[string, string] | undefined>(
    () => (move ? [move.uci.slice(0, 2), move.uci.slice(2, 4)] : undefined),
    [move]
  )

  const onBoardMove = (made: SquareMove): void => {
    if (byHand) void act({ type: 'decide-illegal', decision: { action: 'play', move: made } })
    else if (forcing) void act({ type: 'force-move', move: made })
    else void act({ type: 'human-move', move: made })
  }

  const usualBottom: Color =
    game.black.spec.route === 'human' && game.white.spec.route !== 'human' ? 'b' : 'w'
  const bottom: Color = flipped ? other(usualBottom) : usualBottom
  const top: Color = other(bottom)
  const unrated = over ? unratedReason(game) : bentReason(game)
  const noTakeBack = whyNoTakeBack(game)
  const hasModel = isLlmRoute(game.white.spec.route) || isLlmRoute(game.black.spec.route)

  // Only a model can be talked to, and only while its game is still in the app's memory:
  // one taken out of the library has no conversation left to continue.
  const talkable = (color: Color): boolean =>
    props.context === 'play' && isLlmRoute((color === 'w' ? game.white : game.black).spec.route)

  // A game no engine has looked at, on a computer without one, has nothing to wait for.
  const bar = props.engine || game.moves.some((m) => m.eval) ? barView(game, ply) : undefined
  const accuracy = showEval ? gameAccuracy(game.moves) : { w: undefined, b: undefined }

  const go = (to: number): void => {
    const target = Math.max(0, Math.min(latest, to))
    setShown(target === latest && !over ? null : target)
  }

  // Playing a finished game through, a move a second.
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      setShown((current) => {
        const next = (current ?? latest) + 1
        if (next >= latest) setPlaying(false)
        return Math.min(latest, next)
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [playing, latest])

  const pauseOrResume = (): void => {
    if (over || game.status === 'awaiting-illegal-decision') return
    if (game.status === 'paused') void (game.stepMode ? playOn() : act({ type: 'resume' }))
    else void act({ type: game.pausing ? 'resume' : 'pause' })
  }

  // The game's keys, as long as nothing is being typed and nothing is open over the game.
  const onKey = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
    if (event.ctrlKey || event.altKey || event.metaKey) return
    if (document.querySelector('dialog[open]')) return
    const stepBy = (by: number): void =>
      setShown((current) => {
        const next = Math.max(0, Math.min(latest, (current ?? latest) + by))
        return next === latest && !over ? null : next
      })
    switch (event.key) {
      case 'ArrowLeft':
        stepBy(-1)
        break
      case 'ArrowRight':
        stepBy(1)
        break
      case 'Home':
        go(0)
        break
      case 'End':
        go(latest)
        break
      case ' ':
        // Space on a button presses it, as it does everywhere.
        if (target?.closest('button, summary, a')) return
        // A key held down repeats, and a game must not be paused and resumed ten times a second.
        if (!event.repeat) pauseOrResume()
        break
      case 'n':
      case 'N':
        if (game.status !== 'paused' || event.repeat) return
        void act({ type: 'step' })
        break
      case 'e':
      case 'E':
        setShowEval((was) => !was)
        break
      case 'f':
      case 'F':
        setFlipped((was) => !was)
        break
      case 'Escape':
        if (!over) setShown(null)
        break
      case '?':
        setShowKeys(true)
        break
      default:
        return
    }
    event.preventDefault()
  }
  const keyHandler = useRef(onKey)
  useEffect(() => {
    keyHandler.current = onKey
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => keyHandler.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const library = async (
    what: string,
    work: () => Promise<{ ok: true } | { ok: false; error: string }>
  ): Promise<void> => {
    setProblem(null)
    setBusy(what)
    const outcome = await work()
    setBusy(null)
    if (!outcome.ok) setProblem(outcome.error)
  }

  return (
    <div className="game">
      <header className="game-status" data-status={game.status}>
        <p className="game-status-line" aria-live="polite">
          {over && game.result && <strong>{scoreWord(game.result)}</strong>}
          {statusLine(game, now)}
        </p>
        {unrated && <p className="game-status-note">Does not count for ratings. {unrated}</p>}
        {!over && game.statusNote && game.status === 'running' && (
          <p className="game-status-note">{game.statusNote}</p>
        )}
      </header>

      <div className="game-board" data-eval={showEval || undefined}>
        {showEval && (
          <EvalBar
            win={bar?.eval.win}
            label={bar ? evalLabel(bar.eval) : ''}
            held={bar?.held}
            depth={bar?.eval.depth}
            whiteAtBottom={bottom === 'w'}
          />
        )}
        <Board
          fen={fen}
          bottom={bottom}
          turn={turn}
          lastMove={lastMove}
          check={atLatest ? view.check : false}
          mode={mode}
          destinations={view.destinations}
          arrows={arrows}
          onMove={onBoardMove}
        />
      </div>

      <aside className="game-side">
        <SeatPlate
          color={top}
          seat={top === 'w' ? game.white : game.black}
          game={game}
          accuracy={accuracy[top]}
          onTalk={talkable(top) ? () => setTalkingTo(top) : undefined}
        />
        <IllegalPanel game={game} byHand={byHand} setByHand={setByHand} act={act} />
        {talkingTo && (
          <ChatPanel game={game} color={talkingTo} onClose={() => setTalkingTo(null)} />
        )}
        {!atLatest && !over && (
          <div className="game-back-live">
            <p>
              {move ? `Looking at move ${moveNumberOf(move)}.` : 'Looking at the start.'}{' '}
              {latest - ply} newer.
            </p>
            <button title="Back to the live position (Escape)" onClick={() => go(latest)}>
              Back to the live position
            </button>
          </div>
        )}
        {!talkingTo && <MoveSheet moves={game.moves} shown={ply} onShow={go} marks={showEval} />}
        {!talkingTo && showEval && <EvalGraph moves={game.moves} shown={ply} onShow={go} />}
        {!talkingTo && showEval && (view.judging ?? 0) > 1 && (
          <p className="game-behind">The engine is {view.judging} moves behind.</p>
        )}
        <div
          className="game-nav"
          role="group"
          aria-label="Step through the moves"
          data-hidden={talkingTo !== null || undefined}
        >
          {/* Signs to look at, words for a screen reader: four long words would not fit the row. */}
          <button
            onClick={() => go(0)}
            disabled={ply === 0}
            aria-label="Start"
            title="To the start (Home)"
          >
            «
          </button>
          <button
            onClick={() => go(ply - 1)}
            disabled={ply === 0}
            aria-label="Back"
            title="One move back (left arrow)"
          >
            ‹
          </button>
          <button
            onClick={() => go(ply + 1)}
            disabled={ply >= latest}
            aria-label="Forward"
            title="One move forward (right arrow)"
          >
            ›
          </button>
          <button
            onClick={() => go(latest)}
            disabled={ply >= latest}
            aria-label="End"
            title="To the latest move (End)"
          >
            »
          </button>
          {over && latest > 1 && (
            <button
              aria-pressed={playing}
              onClick={() => {
                if (!playing && ply >= latest) setShown(0)
                setPlaying(!playing)
              }}
            >
              {playing ? 'Stop' : 'Play through'}
            </button>
          )}
          <span className="controls-gap" />
          <button
            aria-pressed={showEval}
            title="Show or hide what the engine thinks (E)"
            onClick={() => setShowEval(!showEval)}
          >
            Engine
          </button>
          <button aria-label="Keys" title="The keys (?)" onClick={() => setShowKeys(true)}>
            ?
          </button>
        </div>
        <SeatPlate
          color={bottom}
          seat={bottom === 'w' ? game.white : game.black}
          game={game}
          accuracy={accuracy[bottom]}
          onTalk={talkable(bottom) ? () => setTalkingTo(bottom) : undefined}
        />
      </aside>

      <footer className="game-controls">
        {handMode && !byHand && (
          <p className="game-forcing">
            Move a piece for {colorName(game.turn)}. Any piece can go to any square.
          </p>
        )}
        {problem && (
          <p className="game-problem" role="alert">
            {problem}
          </p>
        )}
        {over && props.context === 'library' ? (
          <div className="controls-row">
            <button className="primary" onClick={props.onBack}>
              Back to the library
            </button>
            <button
              disabled={busy !== null}
              onClick={() => library('Saving', () => window.api.savePgn(game.id))}
            >
              Save as PGN…
            </button>
            {props.engine && (
              <button
                disabled={busy !== null}
                title="Has the engine look at every move again, for longer"
                onClick={() => library('Analysing', () => window.api.analyseGame(game.id))}
              >
                {busy === 'Analysing' ? 'Analysing…' : 'Analyse again'}
              </button>
            )}
            <span className="controls-gap" />
            {confirmDelete ? (
              <>
                <button
                  className="danger"
                  onClick={async () => {
                    await window.api.deleteGame(game.id)
                    props.onBack?.()
                  }}
                >
                  Delete this game for good
                </button>
                <button onClick={() => setConfirmDelete(false)}>Keep it</button>
              </>
            ) : (
              <button onClick={() => setConfirmDelete(true)}>Delete…</button>
            )}
          </div>
        ) : over ? (
          <div className="controls-row">
            <button className="primary" onClick={props.onNewGame}>
              New game
            </button>
            <button onClick={() => props.onRematch(game)}>Rematch with sides swapped</button>
          </div>
        ) : (
          <div className="controls-row">
            {/* A game still being played can be opened from the library too, and must offer the way back. */}
            {props.context === 'library' && (
              <button onClick={props.onBack}>Back to the library</button>
            )}
            {game.status === 'paused' ? (
              game.stepMode ? (
                <>
                  <button
                    className="primary"
                    title="Play one move (N)"
                    onClick={() => act({ type: 'step' })}
                  >
                    Play one move
                  </button>
                  <button title="Play on without stopping (Space)" onClick={playOn}>
                    Play on without stopping
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="primary"
                    title="Resume (Space)"
                    onClick={() => act({ type: 'resume' })}
                  >
                    Resume
                  </button>
                  <button title="Play one move (N)" onClick={() => act({ type: 'step' })}>
                    Play one move
                  </button>
                </>
              )
            ) : (
              <>
                <button
                  aria-pressed={game.pausing ?? false}
                  title={
                    game.status === 'awaiting-illegal-decision'
                      ? 'Decide about the illegal move first.'
                      : game.pausing
                        ? 'Pauses once this move has been played. Press to carry on instead (Space).'
                        : 'Pause (Space)'
                  }
                  onClick={pauseOrResume}
                  disabled={game.status === 'awaiting-illegal-decision'}
                >
                  {game.pausing ? 'Pausing…' : 'Pause'}
                </button>
                <button
                  aria-pressed={game.stepMode}
                  title="Wait for you before every move"
                  onClick={() => act({ type: 'set-step-mode', on: !game.stepMode })}
                >
                  Step mode
                </button>
              </>
            )}
            <button
              disabled={!game.thinking}
              onClick={() => act({ type: 'cancel-thinking' })}
              title="Stop waiting for this move and pause. It is asked for again when you resume."
            >
              Stop waiting
            </button>
            <button
              aria-pressed={forcing}
              disabled={game.status === 'awaiting-illegal-decision'}
              title={STOPS_COUNTING}
              onClick={() => setForcing(!forcing)}
            >
              {forcing ? 'Cancel the move' : `Move for ${colorName(game.turn)}`}
            </button>
            <button
              disabled={noTakeBack !== null}
              title={noTakeBack ?? STOPS_COUNTING}
              onClick={() => act({ type: 'take-back' })}
            >
              Take back
            </button>
            <span className="controls-gap" />
            <Menu
              label="End the game…"
              items={[
                {
                  label: 'White wins',
                  title: STOPS_COUNTING,
                  onChoose: () => act({ type: 'adjudicate', result: '1-0' })
                },
                {
                  label: 'Draw',
                  title: STOPS_COUNTING,
                  onChoose: () => act({ type: 'adjudicate', result: '1/2-1/2' })
                },
                {
                  label: 'Black wins',
                  title: STOPS_COUNTING,
                  onChoose: () => act({ type: 'adjudicate', result: '0-1' })
                },
                {
                  label: 'No result',
                  title: STOPS_COUNTING,
                  danger: true,
                  onChoose: () => act({ type: 'abort' })
                }
              ]}
            />
          </div>
        )}
      </footer>

      <div className="game-detail">
        {move ? (
          <MoveDetail move={move} game={game} verdict={showEval} />
        ) : (
          <p className="sheet-empty">
            {hasModel ? 'Choose a move to see what the model wrote.' : 'Choose a move to see it.'}
          </p>
        )}
      </div>
      {showKeys && <KeysDialog onClose={() => setShowKeys(false)} />}
    </div>
  )
}
