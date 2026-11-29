// The app's sounds, made as they are needed: there are no sound files.

import { useEffect, useRef } from 'react'
import { soundFor, type Sound } from '@shared/display'
import type { SoundLevel } from '@shared/settings'
import type { GameSnapshot } from '@shared/types'

/** Two fast players must not rattle. */
const LEAST_GAP_MS = 250

/** Each sound as notes: how high, when it starts and how long it lasts, in seconds. */
const NOTES: Record<Sound, [hz: number, at: number, length: number][]> = {
  move: [[420, 0, 0.05]],
  capture: [
    [300, 0, 0.06],
    [220, 0.05, 0.06]
  ],
  check: [
    [620, 0, 0.06],
    [820, 0.07, 0.08]
  ],
  wants: [
    [660, 0, 0.14],
    [880, 0.16, 0.22]
  ],
  end: [
    [523, 0, 0.14],
    [659, 0.15, 0.14],
    [784, 0.3, 0.28]
  ]
}

let context: AudioContext | null = null

function play(sound: Sound): void {
  try {
    context ??= new AudioContext()
    const start = context.currentTime
    for (const [hz, at, length] of NOTES[sound]) {
      const tone = context.createOscillator()
      const volume = context.createGain()
      tone.type = 'triangle'
      tone.frequency.value = hz
      volume.gain.setValueAtTime(0.0001, start + at)
      volume.gain.exponentialRampToValueAtTime(0.16, start + at + 0.01)
      volume.gain.exponentialRampToValueAtTime(0.0001, start + at + length)
      tone.connect(volume).connect(context.destination)
      tone.start(start + at)
      tone.stop(start + at + length + 0.02)
    }
  } catch {
    // No sound can be made on this computer: the game goes on without.
  }
}

/** Makes the sounds of the games being played: moves only of the one on show. */
export function useSounds(level: SoundLevel, onShow: string | null): void {
  const last = useRef(0)
  const seen = useRef(new Map<string, GameSnapshot>())
  useEffect(() => {
    if (level === 'off') return
    const known = seen.current
    const off = window.api.onGameUpdate(({ game }) => {
      const sound = soundFor(known.get(game.id), game)
      known.set(game.id, game)
      if (!sound) return
      const asksForMe = sound === 'wants' || sound === 'end'
      if (!asksForMe && (level !== 'all' || game.id !== onShow)) return
      const now = Date.now()
      if (!asksForMe && now - last.current < LEAST_GAP_MS) return
      last.current = now
      play(sound)
    })
    return () => {
      off()
      known.clear()
    }
  }, [level, onShow])
}
