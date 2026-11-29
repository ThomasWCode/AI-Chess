import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/ipc'
import type { GameSnapshot, RouteStatus } from '@shared/types'
import { useGame } from './lib/hooks'
import { Library } from './pages/Library'
import { LiveGame } from './pages/LiveGame'
import { Rankings } from './pages/Rankings'
import { Series } from './pages/Series'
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
    about: 'Ratings and statistics for every model that has played.'
  },
  {
    id: 'settings',
    name: 'Settings',
    title: 'Settings',
    about: 'Where the app keeps its data, and what it is running on.'
  }
]

function Settings(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    window.api
      .getAppInfo()
      .then(setInfo)
      .catch(() => setFailed(true))
  }, [])

  if (failed) return <p className="empty">The app could not read its own details.</p>
  if (!info) return <p className="empty">Reading the app&apos;s details.</p>

  return (
    <dl className="facts">
      <dt>Version</dt>
      <dd>{info.version}</dd>
      <dt>Data folder</dt>
      <dd>{info.dataDir}</dd>
      <dt>Electron</dt>
      <dd>{info.electron}</dd>
      <dt>Node</dt>
      <dd>{info.node}</dd>
    </dl>
  )
}

function App(): React.JSX.Element {
  const [pageId, setPageId] = useState<PageId>('play')
  const [gameId, setGameId] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [libraryId, setLibraryId] = useState<string | null>(null)
  const [routes, setRoutes] = useState<RouteStatus | null>(null)
  const view = useGame(gameId)
  const replay = useGame(libraryId)
  const page = pages.find((p) => p.id === pageId)!

  useEffect(() => {
    window.api.getRouteStatus().then(setRoutes)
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
  const playing =
    view !== null && view.game.status !== 'finished' && view.game.status !== 'interrupted'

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
              {p.id === 'play' && playing && <span className="rail-live">Game on</span>}
            </button>
          ))}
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
              <Settings />
            ) : null}
          </>
        )}
      </main>
    </div>
  )
}

export default App
