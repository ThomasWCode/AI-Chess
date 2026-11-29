import { useEffect, useState } from 'react'
import { INFO_LEVELS, routeName, seatDetail, seatTitle } from '@shared/types'
import { isModel, type CompetitorStats, type HeadToHead, type StatsReport } from '@shared/stats'
import { duration, money } from '../lib/format'

/** `1642 ± 86`: the rating, and the range the true strength is likely to lie within. */
function ratingText(stats: CompetitorStats): string {
  if (stats.fixed) return String(Math.round(stats.rating))
  if (!stats.rated) return 'No rated games'
  return `${Math.round(stats.rating)} ± ${Math.round(stats.deviation * 2)}`
}

function share(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : ''
}

function perGame(total: number, games: number, places = 1): string {
  return games ? (total / games).toFixed(places) : ''
}

function record(stats: CompetitorStats): string {
  return stats.rated ? `${stats.won} / ${stats.drawn} / ${stats.lost}` : ''
}

function Detail(props: {
  stats: CompetitorStats
  report: StatsReport
  onClose: () => void
}): React.JSX.Element {
  const { stats, report } = props
  const name = (key: string): string => report.competitors.find((c) => c.key === key)?.label ?? key
  const against = report.headToHead
    .filter((pair) => pair.a === stats.key || pair.b === stats.key)
    .map((pair: HeadToHead) => {
      const mine = pair.a === stats.key
      return {
        opponent: name(mine ? pair.b : pair.a),
        won: mine ? pair.aWins : pair.bWins,
        drawn: pair.draws,
        lost: mine ? pair.bWins : pair.aWins
      }
    })
    .sort((x, y) => y.won + y.drawn + y.lost - (x.won + x.drawn + x.lost))
  const model = isModel(stats)

  const facts: [string, string][] = [
    ['Rating', ratingText(stats)],
    ['Rated games', String(stats.rated)],
    ['All finished games', String(stats.games)],
    [
      'Score as White',
      stats.whiteGames
        ? `${stats.whitePoints} of ${stats.whiteGames} (${share(stats.whitePoints, stats.whiteGames)})`
        : ''
    ],
    [
      'Score as Black',
      stats.blackGames
        ? `${stats.blackPoints} of ${stats.blackGames} (${share(stats.blackPoints, stats.blackGames)})`
        : ''
    ],
    ['Accuracy', stats.accuracy !== undefined ? `${Math.round(stats.accuracy)}%` : ''],
    [
      'Errors a game',
      stats.judgedMoves
        ? `${perGame(stats.blunders, stats.games)} blunders, ${perGame(stats.mistakes, stats.games)} mistakes, ${perGame(stats.inaccuracies, stats.games)} inaccuracies`
        : ''
    ]
  ]
  if (model) {
    facts.push(
      ['Illegal answers', `${stats.illegalAnswers} in ${stats.moves} moves`],
      ['Games lost by forfeit', String(stats.forfeits)],
      [
        'Moves before its first illegal answer',
        stats.movesBeforeFirstIllegal !== undefined
          ? `${stats.movesBeforeFirstIllegal.toFixed(1)} on average, over the ${stats.gamesWithIllegal} game${stats.gamesWithIllegal === 1 ? '' : 's'} that had one`
          : 'It has never given one'
      ],
      ['Time a move', stats.moves ? duration(stats.thinkingMs / stats.moves) : ''],
      [
        'Tokens a move',
        stats.moves
          ? `${Math.round(stats.inputTokens / stats.moves).toLocaleString('en-GB')} in, ${Math.round(stats.outputTokens / stats.moves).toLocaleString('en-GB')} out`
          : ''
      ],
      [
        'Cost',
        stats.spec.route.endsWith('-api')
          ? `${money(stats.costUsd)} in all, ${money(stats.games ? stats.costUsd / stats.games : 0)} a game`
          : 'Subscription'
      ]
    )
  }

  return (
    <section className="rank-detail" aria-label={`Figures for ${stats.label}`}>
      <header>
        <div>
          <h2>{seatTitle(stats.spec)}</h2>
          <p>{seatDetail(stats.spec) || routeName(stats.spec.route)}</p>
        </div>
        <button onClick={props.onClose}>Close</button>
      </header>
      <dl className="facts">
        {facts
          .filter(([, value]) => value !== '')
          .map(([label, value]) => (
            <div key={label} className="facts-row">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      {against.length > 0 && (
        <>
          <h3>Against each opponent, in rated games</h3>
          <table className="library-table">
            <thead>
              <tr>
                <th scope="col">Opponent</th>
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
              {against.map((row) => (
                <tr key={row.opponent} data-inert>
                  <td>{row.opponent}</td>
                  <td className="number">{row.won}</td>
                  <td className="number">{row.drawn}</td>
                  <td className="number">{row.lost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}

export function Rankings(): React.JSX.Element {
  const [report, setReport] = useState<StatsReport | null>(null)
  const [level, setLevel] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)

  useEffect(() => {
    window.api.getStats().then(setReport)
  }, [])

  if (!report) return <p className="empty">Working out the rankings.</p>
  if (!report.competitors.length) {
    return (
      <p className="empty">
        No finished games yet. Rankings appear once competitors have played, and mean more with
        every game: a series is the quickest way to get there.
      </p>
    )
  }

  const shown = report.competitors.filter(
    (stats) => !level || !isModel(stats) || (stats.spec.infoLevel ?? 'board') === level
  )
  const open = report.competitors.find((stats) => stats.key === openKey)
  const anchored = report.competitors.some((stats) => stats.fixed && stats.rated > 0)

  return (
    <div className="rankings">
      <div className="library-tools">
        <label className="rank-filter">
          <span>Show models that are told</span>
          <select value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">anything</option>
            {INFO_LEVELS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="rank-note">
        From {report.rated} rated game{report.rated === 1 ? '' : 's'} of {report.games} finished.
        The figure after ± is the range a rating is likely to be within: wide until a competitor has
        played many games.{' '}
        {anchored
          ? 'Stockfish at a set strength keeps the rating it was set to, which ties the others to a known scale.'
          : 'No competitor has played Stockfish at a set strength yet, so these ratings only compare the competitors with each other.'}
      </p>

      <table className="library-table rank-table">
        <thead>
          <tr>
            <th scope="col" className="number">
              Place
            </th>
            <th scope="col">Competitor</th>
            <th scope="col" className="number">
              Rating
            </th>
            <th scope="col" className="number">
              Rated games
            </th>
            <th scope="col" className="number">
              Won / drawn / lost
            </th>
            <th scope="col" className="number">
              Accuracy
            </th>
            <th scope="col" className="number">
              Illegal answers a game
            </th>
            <th scope="col" className="number">
              Time a move
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((stats, index) => (
            <tr
              key={stats.key}
              aria-selected={stats.key === openKey || undefined}
              onClick={() => setOpenKey(stats.key === openKey ? null : stats.key)}
            >
              <td className="number">{index + 1}</td>
              <td>
                <button className="link rank-name">{seatTitle(stats.spec)}</button>
                <small>{seatDetail(stats.spec)}</small>
              </td>
              <td className="number library-result">{ratingText(stats)}</td>
              <td className="number">{stats.rated}</td>
              <td className="number">{record(stats)}</td>
              <td className="number">
                {stats.accuracy !== undefined ? `${Math.round(stats.accuracy)}%` : ''}
              </td>
              <td className="number">
                {isModel(stats) ? perGame(stats.illegalAnswers, stats.games, 2) : ''}
              </td>
              <td className="number">
                {isModel(stats) && stats.moves ? duration(stats.thinkingMs / stats.moves) : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {open && <Detail stats={open} report={report} onClose={() => setOpenKey(null)} />}
    </div>
  )
}
