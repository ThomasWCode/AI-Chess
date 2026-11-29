import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { comparePlacements, pieceWords, saidForMove } from '@shared/display'
import {
  colorName,
  isLlmRoute,
  moveNumberOf,
  seatTitle,
  type Attempt,
  type Color,
  type GameSnapshot,
  type MoveRecord,
  type Recall,
  type TranscriptEntry
} from '@shared/types'
import { classMark, clock, duration, money, tokens } from '../lib/format'
import { useNow, useThinking } from '../lib/hooks'
import { transcriptText } from '../lib/transcript'
import { CopyButton } from './CopyButton'
import { Verdict, type OnLine } from './Eval'

type Transcripts = Record<Color, TranscriptEntry[]>

/** The reply, when it is more than the move alone. */
function moreThanTheMove(reply: string | undefined, moveText: string): reply is string {
  return Boolean(reply) && reply!.trim() !== `MOVE: ${moveText}` && reply!.trim() !== moveText
}

function factsOf(part: Pick<MoveRecord, 'durationMs' | 'usage' | 'costUsd'>): string {
  const facts: string[] = []
  if (part.durationMs !== undefined) facts.push(duration(part.durationMs))
  if (part.usage) {
    facts.push(`tokens ${tokens(part.usage)}`)
    if (part.usage.cachedInputTokens) facts.push(`${part.usage.cachedInputTokens} of them cached`)
  }
  if (part.costUsd) facts.push(money(part.costUsd))
  return facts.join(', ')
}

function AttemptView(props: { attempt: Attempt; number: number }): React.JSX.Element {
  const { attempt } = props
  return (
    <div className="card-attempt">
      <h4>
        Illegal answer {props.number}: {attempt.moveText || 'no move in the reply'}
        {attempt.outcome === 'played-anyway'
          ? ', let stand'
          : attempt.outcome === 'forfeited'
            ? ', forfeited'
            : ''}
      </h4>
      {attempt.reasoningSummary && <pre className="card-thinking">{attempt.reasoningSummary}</pre>}
      {moreThanTheMove(attempt.rawReply, attempt.moveText) && (
        <pre className="card-reply">{attempt.rawReply}</pre>
      )}
      <p className="card-facts">{factsOf(attempt)}</p>
    </div>
  )
}

function attemptsText(attempts: Attempt[]): string[] {
  return attempts.flatMap((attempt) => [
    `Illegal answer: ${attempt.moveText || 'no move in the reply'}`,
    ...(attempt.reasoningSummary ? [`Thinking:\n${attempt.reasoningSummary}`] : []),
    ...(attempt.rawReply ? [`Reply:\n${attempt.rawReply}`] : [])
  ])
}

/** A card as plain text. */
function cardText(move: MoveRecord, name: string): string {
  const parts = [`${moveNumberOf(move)}${move.color === 'w' ? '.' : '…'} ${move.san}, ${name}`]
  parts.push(...attemptsText(move.attempts))
  if (move.comment) parts.push(`Its reason: ${move.comment}`)
  if (move.reasoningSummary) parts.push(`Thinking:\n${move.reasoningSummary}`)
  if (move.rawReply) parts.push(`Reply:\n${move.rawReply}`)
  const facts = factsOf(move)
  if (facts) parts.push(facts)
  return parts.join('\n\n')
}

function Card(props: {
  move: MoveRecord
  name: string
  shown: boolean
  model: boolean
  /** Whether what the model was sent was kept: not for a game brought in. */
  kept: boolean
  marks: boolean
  transcript: TranscriptEntry[] | undefined
  onWantTranscript: () => void
  onShow: () => void
  onLine: OnLine
}): React.JSX.Element {
  const { move } = props
  const player = move.source === 'player'
  const sent = props.transcript ? saidForMove(props.transcript, move.ply) : undefined
  const mark = props.marks ? classMark(move.eval?.class) : ''
  return (
    <article
      className="card"
      data-color={move.color}
      data-shown={props.shown || undefined}
      id={`card-${move.ply}`}
    >
      <header>
        <button
          className="card-move"
          aria-current={props.shown || undefined}
          onClick={props.onShow}
        >
          {moveNumberOf(move)}
          {move.color === 'w' ? '.' : '…'} {move.san}
          {mark && (
            <span className="sheet-mark" data-class={move.eval?.class}>
              {mark}
            </span>
          )}
        </button>
        <span className="card-who">
          {move.source === 'opening'
            ? 'from the opening'
            : move.source === 'admin'
              ? 'played by you'
              : props.name}
        </span>
        {player && <CopyButton label="Copy" text={() => cardText(move, props.name)} />}
      </header>
      {props.marks && props.shown && <Verdict move={move} onLine={props.onLine} />}
      {!move.legal && <p className="detail-flag">Not a legal move. You let it stand.</p>}
      {move.attempts.map((attempt, index) => (
        <AttemptView key={index} attempt={attempt} number={index + 1} />
      ))}
      {move.comment && <p className="card-comment">“{move.comment}”</p>}
      {move.reasoningSummary && (
        <>
          <h4>Its thinking, in summary</h4>
          <pre className="card-thinking">{move.reasoningSummary}</pre>
        </>
      )}
      {moreThanTheMove(move.rawReply, move.san) && (
        <>
          <h4>Its reply</h4>
          <pre className="card-reply">{move.rawReply}</pre>
        </>
      )}
      {player && factsOf(move) && <p className="card-facts">{factsOf(move)}</p>}
      {props.model && props.kept && player && (
        <details
          onToggle={(event) => {
            if (event.currentTarget.open) props.onWantTranscript()
          }}
        >
          <summary>What it was sent</summary>
          {sent === undefined ? (
            <p>Reading it.</p>
          ) : sent.length ? (
            <pre className="card-sent">
              {transcriptText(
                sent.filter((entry) => entry.from === 'app'),
                props.name
              )}
            </pre>
          ) : (
            <p>
              This was kept before the app noted which move a message was for. It is in the whole
              conversation.
            </p>
          )}
        </details>
      )}
    </article>
  )
}

/** Where a model playing blind said the pieces were, against where they are. */
function RecallCard(props: {
  game: GameSnapshot
  recall: Recall
  onShow: (recall: Recall) => void
}): React.JSX.Element {
  const { game, recall } = props
  const seat = recall.color === 'w' ? game.white : game.black
  const move = game.moves[recall.ply - 1]
  const wrong = recall.placement
    ? comparePlacements(move ? move.fenAfter : game.startFen, recall.placement)
    : []
  return (
    <article className="card card-recall" data-color={recall.color} data-whole>
      <header>
        <span className="card-who">
          Where {seatTitle(seat.spec)}, {colorName(recall.color)}, thinks the pieces are
          {move ? `, after ${moveNumberOf(move)}${move.color === 'w' ? '.' : '…'} ${move.san}` : ''}
        </span>
      </header>
      {!recall.placement ? (
        <>
          <p>Its answer is not a position the app can read.</p>
          <pre className="card-reply">{recall.text}</pre>
        </>
      ) : wrong.length === 0 ? (
        <p>It has every piece right.</p>
      ) : (
        <>
          <p>
            {wrong.length} square{wrong.length === 1 ? '' : 's'} wrong.{' '}
            <button className="link" onClick={() => props.onShow(recall)}>
              Show what it believes
            </button>
          </p>
          <ul className="card-wrong">
            {wrong.map(({ square, real, believed }) => (
              <li key={square}>
                {square}: it believes {pieceWords(believed)}, and there is {pieceWords(real)}
              </li>
            ))}
          </ul>
        </>
      )}
    </article>
  )
}

/** The move being thought about: the clock, and what the model says as it thinks. */
function LiveCard(props: { game: GameSnapshot; text: string }): React.JSX.Element | null {
  const { game, text } = props
  const thinking = game.thinking
  const now = useNow(Boolean(thinking))
  if (!thinking) return null
  const seat = thinking.color === 'w' ? game.white : game.black
  if (!isLlmRoute(seat.spec.route)) return null
  return (
    <article className="card card-live" data-color={thinking.color} data-whole>
      <header>
        <span className="card-who">
          {seatTitle(seat.spec)}, {colorName(thinking.color)}, thinking
        </span>
        <span className="card-clock">{clock(now - thinking.since)}</span>
      </header>
      {text ? (
        <pre className="card-thinking">{text}</pre>
      ) : (
        <p className="card-facts">
          {seat.spec.route === 'claude-cli'
            ? 'The Claude CLI says nothing while it thinks.'
            : 'Nothing of its thinking has come yet.'}
        </p>
      )}
    </article>
  )
}

/** A route that gives no summary of its thinking, said once. */
function silentRoutes(game: GameSnapshot): string | null {
  const silent = (['w', 'b'] as Color[]).filter(
    (color) => (color === 'w' ? game.white : game.black).spec.route === 'claude-cli'
  )
  if (!silent.length) return null
  return 'The Claude CLI gives no summary of its thinking, only how many tokens it took.'
}

/** Everything the models said, a card for each move. */
export function ThinkingPanel(props: {
  game: GameSnapshot
  shown: number
  /** Whether the latest move is the one on show. */
  atLatest: boolean
  marks: boolean
  onShow: (ply: number) => void
  onLine: OnLine
  onConversation: (color: Color) => void
  onRecall: (recall: Recall) => void
}): React.JSX.Element {
  const { game, shown } = props
  const [side, setSide] = useState<'both' | Color>('both')
  const [transcripts, setTranscripts] = useState<Transcripts | null>(null)
  const [wanted, setWanted] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  /** Whether the list is at its end, and so follows the game. */
  const following = useRef(true)
  const kept = !game.flags.imported

  useEffect(() => {
    if (!wanted) return
    let stale = false
    window.api.getTranscript(game.id).then((all) => {
      if (!stale) setTranscripts(all ?? { w: [], b: [] })
    })
    return () => {
      stale = true
    }
  }, [wanted, game.id, game.moves.length])

  // A new move is followed only while the list is at its end: the admin who has scrolled up to
  // read is left where they are.
  useLayoutEffect(() => {
    if (props.atLatest && following.current && list.current) {
      list.current.scrollTop = list.current.scrollHeight
    }
  }, [game.moves.length, game.recalls?.length, game.unplayedAttempts, props.atLatest, side])

  // Choosing a move anywhere brings its card into view.
  useEffect(() => {
    if (props.atLatest) return
    list.current?.querySelector(`#card-${shown}`)?.scrollIntoView({ block: 'nearest' })
  }, [shown, props.atLatest])

  const live = useThinking(game.id, game.thinking?.since)
  useLayoutEffect(() => {
    if (props.atLatest && following.current && list.current) {
      list.current.scrollTop = list.current.scrollHeight
    }
  }, [live, game.thinking, props.atLatest])

  const seatOf = (color: Color): GameSnapshot['white'] => (color === 'w' ? game.white : game.black)
  const moves = game.moves.filter((move) => side === 'both' || move.color === side)
  // After the card of the move it was asked at, or of the last before it that is listed.
  const recallsAt = (ply: number): React.JSX.Element[] => {
    const listed = [0, ...moves.map((move) => move.ply)]
    return (game.recalls ?? [])
      .filter((recall) => side === 'both' || recall.color === side)
      .filter((recall) => Math.max(...listed.filter((p) => p <= recall.ply)) === ply)
      .map((recall) => (
        <RecallCard key={recall.at} game={game} recall={recall} onShow={props.onRecall} />
      ))
  }
  const note = silentRoutes(game)
  const last = game.unplayedAttempts

  return (
    <div className="thinking">
      <div className="thinking-head">
        <div className="chat-mode" role="radiogroup" aria-label="Whose moves">
          {(['both', 'w', 'b'] as const).map((which) => (
            <label key={which}>
              <input type="radio" checked={side === which} onChange={() => setSide(which)} />
              {which === 'both' ? 'Both' : colorName(which)}
            </label>
          ))}
        </div>
        {kept &&
          (['w', 'b'] as Color[])
            .filter((color) => isLlmRoute(seatOf(color).spec.route))
            .map((color) => (
              <button key={color} className="link" onClick={() => props.onConversation(color)}>
                {colorName(color)}’s whole conversation
              </button>
            ))}
      </div>
      {note && <p className="thinking-note">{note}</p>}
      <div
        className="thinking-list"
        ref={list}
        tabIndex={0}
        role="region"
        aria-label="What the models said"
        onScroll={(event) => {
          const at = event.currentTarget
          following.current = at.scrollHeight - at.scrollTop - at.clientHeight < 24
        }}
      >
        {!moves.length && !game.thinking && <p className="sheet-empty">No moves yet.</p>}
        {recallsAt(0)}
        {moves.map((move) => (
          <Fragment key={`${move.ply}:${move.uci}`}>
            <Card
              move={move}
              name={seatTitle(seatOf(move.color).spec)}
              shown={move.ply === shown}
              model={isLlmRoute(seatOf(move.color).spec.route)}
              kept={kept}
              marks={props.marks}
              transcript={transcripts?.[move.color]}
              onWantTranscript={() => setWanted(true)}
              onShow={() => props.onShow(move.ply)}
              onLine={props.onLine}
            />
            {recallsAt(move.ply)}
          </Fragment>
        ))}
        {game.thinking && (side === 'both' || game.thinking.color === side) && (
          <LiveCard game={game} text={live} />
        )}
        {last && (side === 'both' || last.color === side) && (
          <article className="card" data-color={last.color} data-whole>
            <header>
              <span className="card-who">
                {seatTitle(seatOf(last.color).spec)}, on the turn it forfeited
              </span>
              <CopyButton label="Copy" text={() => attemptsText(last.attempts).join('\n\n')} />
            </header>
            {last.attempts.map((attempt, index) => (
              <AttemptView key={index} attempt={attempt} number={index + 1} />
            ))}
          </article>
        )}
      </div>
    </div>
  )
}
