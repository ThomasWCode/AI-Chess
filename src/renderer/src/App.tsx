import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/ipc'

type PageId = 'play' | 'library' | 'series' | 'rankings' | 'settings'

const pages: { id: PageId; name: string; title: string; about: string }[] = [
  {
    id: 'play',
    name: 'Play',
    title: 'Play',
    about: 'Set up a game between two models and watch it move by move.'
  },
  {
    id: 'library',
    name: 'Library',
    title: 'Library',
    about: 'Every finished game, ready to replay.'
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
  const page = pages.find((p) => p.id === pageId)!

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
            </button>
          ))}
        </div>
      </nav>
      <main className="page">
        <header className="page-head">
          <h1>{page.title}</h1>
          <p>{page.about}</p>
        </header>
        {pageId === 'settings' ? (
          <Settings />
        ) : (
          <p className="empty">This section is not built yet. It arrives in a later version.</p>
        )}
      </main>
    </div>
  )
}

export default App
