import { useEffect, useState } from 'react'
import { mergeThinking } from '@shared/display'
import type { GameSnapshot, GameView, ThinkingText } from '@shared/types'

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

/** What the model a game is waiting on has said it is thinking, as it comes. */
export function useThinking(id: string, since: number | undefined): string {
  const [so, setSo] = useState<Pick<ThinkingText, 'since' | 'text'> | null>(null)
  useEffect(() => {
    let stale = false
    let held: Pick<ThinkingText, 'since' | 'text'> | null = null
    const put = (next: Pick<ThinkingText, 'since' | 'text'>): void => {
      held = next
      setSo(next)
    }
    // What came before this window was listening.
    const ask = (): void => {
      window.api.getThinking(id).then((whole) => {
        if (stale || !whole) return
        if (held?.since === whole.since && held.text.length >= whole.text.length) return
        put(whole)
      })
    }
    ask()
    const off = window.api.onThinking((piece) => {
      if (piece.id !== id) return
      const merged = mergeThinking(held, piece)
      if (merged) put(merged)
      else ask()
    })
    return () => {
      stale = true
      off()
    }
  }, [id])
  // Text from a request that is over belongs to nothing.
  return so && so.since === since ? so.text : ''
}

/** The games being played now, kept current by the main process's updates. Newest first. */
export function useActiveGames(): GameSnapshot[] {
  const [games, setGames] = useState<GameSnapshot[]>([])
  useEffect(() => {
    const put = (all: GameSnapshot[], game: GameSnapshot): GameSnapshot[] => {
      const rest = all.filter((g) => g.id !== game.id)
      if (game.status === 'finished' || game.status === 'interrupted') {
        return rest.length === all.length ? all : rest
      }
      return [...rest, game].sort((a, b) => b.createdAt - a.createdAt)
    }
    window.api.listActiveGames().then((active) => {
      setGames((all) => active.reduce((sum, view) => put(sum, view.game), all))
    })
    return window.api.onGameUpdate(({ game }) => setGames((all) => put(all, game)))
  }, [])
  return games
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
