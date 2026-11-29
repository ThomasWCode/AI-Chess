import { useEffect, useMemo, useRef, useState } from 'react'
import {
  barView,
  comparePlacements,
  materialLead,
  piecesTaken,
  whyNoRecall,
  whyNoTakeBack
} from '@shared/display'
import {
  colorName,
  isLlmRoute,
  gameAccuracy,
  moveNumberOf,
  other,
  type Color,
  type GameSnapshot,
  type GameView,
  type Recall,
  type SquareMove
} from '@shared/types'
import { Board, type BoardArrow } from '../components/Board'
import { ChatPanel } from '../components/Chat'
import { ConversationDialog } from '../components/Conversation'
import { EvalBar, EvalGraph, type OnLine } from '../components/Eval'
import { IllegalPanel, type Act } from '../components/IllegalPanel'
import { KeysDialog } from '../components/Keys'
import { Menu } from '../components/Menu'
import { MoveDetail } from '../components/MoveDetail'
import { MoveSheet } from '../components/MoveSheet'
import { ResultCard } from '../components/ResultCard'
import { SeatPlate } from '../components/SeatPlate'
import { SidePanel, type SideTab } from '../components/SidePanel'
import { ThinkingPanel } from '../components/Thinking'
import { useNow, useStored } from '../lib/hooks'
import {
  bentReason,
  clock,
  evalLabel,
  money,
  resultLine,
  scoreWord,
  unratedReason,
  turnWords,
  STOPS_COUNTING
} from '../lib/format'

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
  const [tab, setTab] = useStored<SideTab>('side-tab', 'moves')
  const [talkingTo, setTalkingTo] = useState<Color | null>(null)
  const [conversation, setConversation] = useState<Color | null>(null)
  // A position of the engine's line, shown in place of the game's. It belongs to the move it was
  // opened from, and lapses when another is shown.
  const [preview, setPreview] = useState<{ ply: number; san: string; fen: string } | null>(null)
  // Where a model believes the pieces are, on the board beside where they are. It belongs to the
  // position it was asked about, and lapses when another is shown.
  const [belief, setBelief] = useState<Recall | null>(null)
  const [recalling, setRecalling] = useState<Color | null>(null)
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
  const line = preview?.ply === ply ? preview : null
  const fen = line ? line.fen : move ? move.fenAfter : game.startFen
  const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w'

  const humanToMove =
    !over &&
    game.status === 'running' &&
    (game.turn === 'w' ? game.white : game.black).spec.route === 'human'
  const believing = belief?.ply === ply && !line ? belief : null
  const handMode = atLatest && !over && !line && !believing && (forcing || byHand)
  const mode =
    !atLatest || over || line ? 'view' : handMode ? 'free' : humanToMove ? 'legal' : 'view'

  // The engine's choice where the game stands, never while a person is to move in it.
  const personToMove = !over && (game.turn === 'w' ? game.white : game.black).spec.route === 'human'
  const next = game.moves[ply]
  const best =
    showEval && !line && !personToMove
      ? (move?.eval?.nextBest ?? (next?.legal ? next.eval?.bestMove : undefined))
      : undefined
  const reading = atLatest && !line ? game.pendingIllegal?.reading : undefined
  const arrows = useMemo<BoardArrow[]>(() => {
    const out: BoardArrow[] = []
    if (best) out.push({ from: best.slice(0, 2), to: best.slice(2, 4), kind: 'best' })
    if (reading) out.push({ from: reading.from, to: reading.to, kind: 'flag' })
    return out
  }, [reading, best])
  const lastMove = useMemo<[string, string] | undefined>(
    () => (move && !line ? [move.uci.slice(0, 2), move.uci.slice(2, 4)] : undefined),
    [move, line]
  )

  const plyNow = useRef(ply)
  useEffect(() => {
    plyNow.current = ply
  })
  const onLine: OnLine = async (sans, from, index) => {
    const fens = await window.api.lineFens(from, sans.slice(0, index + 1))
    // Another move may have been chosen while the line was worked out.
    if (!fens[index] || plyNow.current !== ply) return
    setPlaying(false)
    setBelief(null)
    setPreview({ ply, san: sans[index], fen: fens[index] })
  }

  const beliefs = useMemo(
    () => (believing?.placement ? comparePlacements(fen, believing.placement) : undefined),
    [believing, fen]
  )
  const askRecall = async (color: Color): Promise<void> => {
    setProblem(null)
    setRecalling(color)
    chooseTab('thinking')
    const outcome = await window.api.recall(game.id, color)
    setRecalling(null)
    if (!outcome.ok) setProblem(outcome.error)
  }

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

  // Only a model can be talked to, and only while its game is still in the app's memory:
  // one taken out of the library has no conversation left to continue.
  const talkable = (color: Color): boolean =>
    props.context === 'play' && isLlmRoute((color === 'w' ? game.white : game.black).spec.route)

  // A game no engine has looked at, on a computer without one, has nothing to wait for.
  const bar = props.engine || game.moves.some((m) => m.eval) ? barView(game, ply) : undefined
  const accuracy = showEval ? gameAccuracy(game.moves) : { w: undefined, b: undefined }

  const taken = piecesTaken(game.moves, ply)
  const lead = materialLead(move ? move.fenAfter : game.startFen)
  const choices = (['w', 'b'] as Color[]).filter(talkable)
  const tabs: SideTab[] = [
    ...(over ? (['result'] as const) : []),
    'moves',
    'thinking',
    ...(choices.length ? (['chat'] as const) : [])
  ]
  // The result is shown once, as the game ends, and after that like any other tab.
  const [endSeen, setEndSeen] = useState(over)
  const openTab: SideTab = over && !endSeen ? 'result' : tabs.includes(tab) ? tab : 'moves'
  const chooseTab = (to: SideTab): void => {
    // There is no result to have seen until the game is over.
    if (over) setEndSeen(true)
    setTab(to)
  }
  const chattingWith = talkingTo && choices.includes(talkingTo) ? talkingTo : choices[0]
  const spent = game.white.costUsd + game.black.costUsd
  const liveEval = game.moves[ply - 1]?.eval
  // What the cap is raised to unless another figure is put in: the same again.
  const [newCap, setNewCap] = useState<number | null>(null)
  const raised =
    newCap ?? Math.max((game.budgetUsd ?? 0) * 2, Math.ceil((spent + 0.01) * 100) / 100)

  const talk = (color: Color): void => {
    setTalkingTo(color)
    chooseTab('chat')
  }
  const plate = (color: Color): React.JSX.Element => {
    const seat = color === 'w' ? game.white : game.black
    const ahead = color === 'w' ? lead : -lead
    return (
      <SeatPlate
        color={color}
        seat={seat}
        game={game}
        accuracy={accuracy[color]}
        onTalk={talkable(color) ? () => talk(color) : undefined}
        onConversation={
          isLlmRoute(seat.spec.route) && !game.flags.imported
            ? () => setConversation(color)
            : undefined
        }
        onRecall={
          talkable(color) && seat.spec.infoLevel === 'blind' ? () => askRecall(color) : undefined
        }
        noRecall={
          recalling === color
            ? 'It has been asked, and has not answered yet.'
            : whyNoRecall(game, color)
        }
        taken={taken[color]}
        lead={Math.max(0, ahead)}
      />
    )
  }

  const go = (to: number): void => {
    setPreview(null)
    setBelief(null)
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
    const stepBy = (by: number): void => {
      setPreview(null)
      setBelief(null)
      setShown((current) => {
        const next = Math.max(0, Math.min(latest, (current ?? latest) + by))
        return next === latest && !over ? null : next
      })
    }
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
        // Out of the engine's line first, and then back to the live position.
        if (line) setPreview(null)
        else if (believing) setBelief(null)
        else if (!over) setShown(null)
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

  // What can be done with a game that is over, wherever it is looked at.
  const keeping = (
    <>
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
    </>
  )
  const rule = game.illegalPolicy ?? game.config.illegalPolicy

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
        {!over && rule.mode === 'auto' && props.context === 'play' && (
          <p className="game-status-note">
            Illegal answers are asked again up to {rule.retries} times, then forfeited.{' '}
            <button
              className="link"
              onClick={() => act({ type: 'set-illegal-policy', policy: { mode: 'ask' } })}
            >
              Ask me instead
            </button>
          </p>
        )}
        <p className="game-top">
          {game.config.openingName && <span>{game.config.openingName}</span>}
          <span>Move {Number(game.fen.split(' ')[5]) || 1}</span>
          {showEval && liveEval && <strong title="The engine's view">{evalLabel(liveEval)}</strong>}
          {(spent > 0 || game.budgetUsd !== undefined) && (
            <span title="What the game has cost so far">
              {money(spent)}
              {game.budgetUsd !== undefined && ` of ${money(game.budgetUsd)}`}
              {(game.white.costUnknown || game.black.costUnknown) && ', not all of it counted'}
            </span>
          )}
        </p>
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
          beliefs={beliefs}
          onMove={onBoardMove}
        />
        {believing && (
          <div className="game-line" role="status">
            <p>
              What {colorName(believing.color)} believes, faint on the {believing.wrong} square
              {believing.wrong === 1 ? '' : 's'} it has wrong.
            </p>
            <button title="Back to the game (Escape)" onClick={() => setBelief(null)}>
              Back to the game
            </button>
          </div>
        )}
        {line && (
          <div className="game-line" role="status">
            <p>The engine&apos;s line after {line.san}, not the game.</p>
            <button title="Back to the game (Escape)" onClick={() => setPreview(null)}>
              Back to the game
            </button>
          </div>
        )}
      </div>

      <aside className="game-side">
        {plate(top)}
        <IllegalPanel game={game} byHand={byHand} setByHand={setByHand} act={act} />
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
        <SidePanel tabs={tabs} chosen={openTab} onChoose={chooseTab}>
          {openTab === 'result' ? (
            <ResultCard game={game} marks={showEval} onShow={go} />
          ) : openTab === 'moves' ? (
            <>
              <MoveSheet moves={game.moves} shown={ply} onShow={go} marks={showEval} />
              {showEval && <EvalGraph moves={game.moves} shown={ply} onShow={go} />}
              {showEval && (view.judging ?? 0) > 1 && (
                <p className="game-behind">The engine is {view.judging} moves behind.</p>
              )}
              {move && <MoveDetail move={move} game={game} verdict={showEval} onLine={onLine} />}
            </>
          ) : openTab === 'thinking' ? (
            <ThinkingPanel
              game={game}
              shown={ply}
              atLatest={atLatest}
              marks={showEval}
              onShow={go}
              onLine={onLine}
              onConversation={setConversation}
              onRecall={(recall) => {
                go(recall.ply)
                setBelief(recall)
              }}
            />
          ) : (
            chattingWith && (
              <ChatPanel
                game={game}
                color={chattingWith}
                choices={choices}
                onChoose={setTalkingTo}
              />
            )
          )}
        </SidePanel>
        <div className="game-nav" role="group" aria-label="Step through the moves">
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
                setPreview(null)
                setBelief(null)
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
          <button
            aria-pressed={flipped}
            aria-label="Turn the board round"
            title="Turn the board round (F)"
            onClick={() => setFlipped(!flipped)}
          >
            ⇅
          </button>
          <button aria-label="Keys" title="The keys (?)" onClick={() => setShowKeys(true)}>
            ?
          </button>
        </div>
        {plate(bottom)}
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
            {keeping}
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
            {keeping}
          </div>
        ) : (
          <div className="controls-row">
            {/* A game still being played can be opened from the library too, and must offer the way back. */}
            {props.context === 'library' && (
              <button onClick={props.onBack}>Back to the library</button>
            )}
            {game.capped ? (
              <form
                className="raise-cap"
                onSubmit={(e) => {
                  e.preventDefault()
                  void act({ type: 'set-budget', budgetUsd: raised })
                  setNewCap(null)
                }}
              >
                <label>
                  Raise the cap to ${' '}
                  <input
                    type="number"
                    className="inline-number"
                    min={0.01}
                    step={0.01}
                    value={raised}
                    onChange={(e) => setNewCap(Math.max(0.01, Number(e.target.value) || 0.01))}
                  />
                </label>
                <button className="primary" disabled={raised <= spent}>
                  Carry on
                </button>
              </form>
            ) : game.status === 'paused' ? (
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
              disabled={!game.thinking && !game.holding}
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

      <p className="unseen" aria-live="polite">
        {latest > 0 && atLatest
          ? `${colorName(game.moves[latest - 1].color)} played ${game.moves[latest - 1].san}.`
          : ''}
      </p>
      {conversation && (
        <ConversationDialog
          game={game}
          color={conversation}
          onClose={() => setConversation(null)}
        />
      )}
      {showKeys && <KeysDialog onClose={() => setShowKeys(false)} />}
    </div>
  )
}
