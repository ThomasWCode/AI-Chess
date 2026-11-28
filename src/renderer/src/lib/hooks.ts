import { useEffect, useState } from 'react'
import type { GameView } from '@shared/types'

/** The live state of a game: fetched once, then kept current by the main process's updates. */
export function useGame(id: string | null): GameView | null {
  const [view, setView] = useState<GameView | null>(null)

  useEffect(() => {
    if (!id) return
    let stale = false
    window.api.getGame(id).then((fetched) => {
      if (!stale) setView(fetched)
    })
    const off = window.api.onGameUpdate((update) => {
      if (update.game.id === id) setView(update)
    })
    return () => {
      stale = true
      off()
    }
  }, [id])

  return view && view.game.id === id ? view : null
}

/** The time now, refreshed a few times a second while `running` is true. */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [running])
  return now
}

/** A value kept in the browser's storage between runs of the app. */
export function useStored<T>(
  key: string,
  initial: T
): [T, (next: T | ((previous: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  })
  // Two changes made in the same moment must each build on the other, so a change may be
  // given as a function of the value as it then stands.
  const set = (next: T | ((previous: T) => T)): void => {
    setValue((previous) => {
      const value = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next
      try {
        localStorage.setItem(key, JSON.stringify(value))
      } catch {
        // Storage is full or switched off: the value still holds for this run.
      }
      return value
    })
  }
  return [value, set]
}
