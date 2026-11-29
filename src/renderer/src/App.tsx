import { useEffect, useState } from 'react'
import { colorName, seatTitle, type GameSnapshot, type RouteStatus } from '@shared/types'
import type { SoundLevel } from '@shared/settings'
import { useActiveGames, useGame } from './lib/hooks'
import { useSounds } from './lib/sounds'
import { Library } from './pages/Library'
import { LiveGame } from './pages/LiveGame'
import { Rankings } from './pages/Rankings'
import { Series } from './pages/Series'
import { Settings } from './pages/Settings'
import { Setup } from './pages/Setup'

type PageId = 'play' | 'library' | 'series' | 'rankings' | 'settings'

const pages: { id: PageId; name: string; title: string; about: string }[] = [
  {
    id: 'play',
    name: 'Play',
    title: 'New game',
    about: 'Seat two players, choose the rules, and watch the game move by move.'
  },
  {
    id: 'library',
    name: 'Library',
    title: 'Library',
    about: 'Every game that has been played, ready to replay.'
  },
  {
    id: 'series',
    name: 'Series',
    title: 'Series',
    about: 'Queue many games between several models and let them run.'
  },
  {
    id: 'rankings',
    name: 'Rankings',
    title: 'Rankings',
    about: 'Ratings and figures for every competitor that has played.'
  },
  {
    id: 'settings',
    name: 'Settings',
    title: 'Settings',
    about:
      'What the app found on this computer, where it keeps its games, and the prices it counts with.'
  }
]

function App(): React.JSX.Element {
  const [pageId, setPageId] = useState<PageId>('play')
  const [gameId, setGameId] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [libraryId, setLibraryId] = useState<string | null>(null)
  const [routes, setRoutes] = useState<RouteStatus | null>(null)
  const [sounds, setSounds] = useState<SoundLevel>('off')
  const [quiet, setQuiet] = useState(true)
  const view = useGame(gameId)
  const replay = useGame(libraryId)
  const page = pages.find((p) => p.id === pageId)!

  useEffect(() => {
    window.api.getRouteStatus().then(setRoutes)
    window.api.getSettings().then((view) => setSounds(view.settings.sounds))
    window.api.getAppInfo().then((info) => setQuiet(info.quiet))
  }, [])

  // A game already being played when the window opens is picked up again.
  useEffect(() => {
    window.api.listActiveGames().then((active) => {
      if (active.length) setGameId((current) => current ?? active[0].game.id)
    })
  }, [])

  const rematch = async (game: GameSnapshot): Promise<void> => {
    setProblem(null)
    const outcome = await window.api.startGame({
      ...game.config,
      white: game.config.black,
      black: game.config.white
    })
    if (outcome.ok) setGameId(outcome.value)
    else setProblem(outcome.error)
  }

  const showingReplay = pageId === 'library' && replay !== null
  const showingGame = (pageId === 'play' && view !== null) || showingReplay
  const engine = routes?.engine.found ?? false
  const active = useActiveGames()
  const wanting = active.some(
    (game) =>
      game.status === 'awaiting-illegal-decision' ||
      game.status === 'waiting-for-limit' ||
      game.capped
  )
  // Offered when there is another game to go to than the one on show.
  const others = active.length > 1 || active.some((game) => game.id !== gameId)
  useSounds(quiet ? 'off' : sounds, pageId === 'play' ? gameId : null)

  // A game deleted or ended elsewhere leaves its place to another that is being played.
  const watch = (id: string): void => {
    setGameId(id)
    setPageId('play')
  }

  return (
    <div className="shell">
      <nav className="rail" aria-label="Sections">
        <div className="rail-name">AI Chess</div>
        <div className="rail-nav">
          {pages.map((p) => (
            <button
              key={p.id}
              className="rail-link"
              aria-current={p.id === pageId ? 'page' : undefined}
              onClick={() => setPageId(p.id)}
            >
              {p.name}
              {p.id === 'play' && active.length > 0 && (
                <span className="rail-live" data-wants={wanting || undefined}>
                  {wanting ? 'Needs you' : 'Game on'}
                </span>
              )}
            </button>
          ))}
          {others && (
            <div className="rail-games" role="group" aria-label="Games being played">
              <p>Being played</p>
              {active.map((game) => (
                <button
                  key={game.id}
                  aria-current={pageId === 'play' && game.id === gameId ? 'true' : undefined}
                  data-wants={game.status === 'awaiting-illegal-decision' || undefined}
                  title={`${seatTitle(game.white.spec)} v ${seatTitle(game.black.spec)}`}
                  onClick={() => watch(game.id)}
                >
                  <span>
                    {seatTitle(game.white.spec)} v {seatTitle(game.black.spec)}
                  </span>
                  <small>
                    Move {Number(game.fen.split(' ')[5]) || 1}, {colorName(game.turn)} to move
                  </small>
                </button>
              ))}
            </div>
          )}
        </div>
      </nav>
      <main className={showingGame ? 'page page-game' : 'page'}>
        {showingReplay ? (
          <LiveGame
            key={replay.game.id}
            view={replay}
            context="library"
            engine={engine}
            onNewGame={() => setLibraryId(null)}
            onRematch={rematch}
            onBack={() => setLibraryId(null)}
          />
        ) : showingGame && view ? (
          <>
            {problem && (
              <p className="game-problem" role="alert">
                The rematch could not start. {problem}
              </p>
            )}
            <LiveGame
              key={view.game.id}
              view={view}
              context="play"
              engine={engine}
              onNewGame={() => setGameId(null)}
              onRematch={rematch}
            />
          </>
        ) : (
          <>
            <header className="page-head">
              <h1>{page.title}</h1>
              <p>{page.about}</p>
            </header>
            {pageId === 'play' ? (
              <Setup onStarted={setGameId} />
            ) : pageId === 'library' ? (
              <Library onOpen={setLibraryId} />
            ) : pageId === 'series' ? (
              <Series
                status={routes}
                onOpenGame={(id, playing) => {
                  // A game still being played is watched; a finished one is replayed.
                  if (playing) {
                    setGameId(id)
                    setPageId('play')
                  } else {
                    setLibraryId(id)
                    setPageId('library')
                  }
                }}
              />
            ) : pageId === 'rankings' ? (
              <Rankings />
            ) : pageId === 'settings' ? (
              <Settings onSaved={(settings) => setSounds(settings.sounds)} />
            ) : null}
          </>
        )}
      </main>
    </div>
  )
}

export default App
