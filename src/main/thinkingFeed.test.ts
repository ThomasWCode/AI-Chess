import { describe, expect, it } from 'vitest'
import { mergeThinking } from '@shared/display'
import type { ThinkingText } from '@shared/types'
import { ThinkingFeed } from './thinkingFeed'

function feed(): {
  feed: ThinkingFeed
  sent: ThinkingText[]
  tick: () => void
  timers: () => number
} {
  const sent: ThinkingText[] = []
  let timers: (() => void)[] = []
  let set = 0
  return {
    sent,
    timers: () => set,
    tick: () => {
      const now = timers
      timers = []
      for (const work of now) work()
    },
    feed: new ThinkingFeed({
      send: (piece) => sent.push(piece),
      later: (work) => {
        set++
        timers.push(work)
      }
    })
  }
}

const piece = (text: string, since = 1, id = 'g'): Omit<ThinkingText, 'at'> => ({
  id,
  color: 'w',
  ply: 1,
  since,
  text
})

describe('what a model says as it thinks', () => {
  it('is gathered and sent together, not a word at a time', () => {
    const { feed: f, sent, tick, timers } = feed()
    f.add(piece('The '))
    f.add(piece('centre'))
    expect(sent).toEqual([])
    expect(timers()).toBe(1)
    tick()
    expect(sent).toEqual([{ ...piece('The centre'), at: 0 }])
    f.add(piece(' first'))
    tick()
    expect(sent[1]).toMatchObject({ text: ' first', at: 10 })
    expect(f.so('g')?.text).toBe('The centre first')
  })

  it('is let go when the request is over, what was not yet sent included', () => {
    const { feed: f, sent, tick } = feed()
    f.add(piece('Half a thought'))
    f.waitingOn('g', undefined)
    tick()
    expect(sent).toEqual([])
    expect(f.so('g')).toBeNull()
  })

  it('starts afresh for another request, and keeps games apart', () => {
    const { feed: f, sent, tick } = feed()
    f.add(piece('old', 1))
    f.waitingOn('g', 2)
    f.add(piece('new', 2))
    f.add(piece('elsewhere', 1, 'h'))
    tick()
    expect(sent.map((p) => `${p.id}:${p.text}:${p.at}`)).toEqual(['g:new:0', 'h:elsewhere:0'])
  })
})

describe('putting the pieces together', () => {
  const at = (text: string, from: number, since = 1): ThinkingText => ({
    ...piece(text, since),
    at: from
  })

  it('adds each to what came before, and does not repeat what is there already', () => {
    const first = mergeThinking(null, at('The centre', 0))
    expect(first).toEqual({ since: 1, text: 'The centre' })
    expect(mergeThinking(first, at(' first', 10))).toEqual({ since: 1, text: 'The centre first' })
    // The whole was asked for, and a piece of it comes after.
    expect(mergeThinking({ since: 1, text: 'The centre first' }, at(' first', 10))).toEqual({
      since: 1,
      text: 'The centre first'
    })
  })

  it('starts again for another request, and says when something was missed', () => {
    expect(mergeThinking({ since: 1, text: 'old' }, at('new', 0, 2))).toEqual({
      since: 2,
      text: 'new'
    })
    expect(mergeThinking(null, at('late', 10))).toBeNull()
    expect(mergeThinking({ since: 1, text: 'The' }, at('late', 10))).toBeNull()
  })
})
