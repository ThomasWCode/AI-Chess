import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { START_FEN, type MoveRecord } from '@shared/types'
import { forceMove } from '../core/board'
import { playLine } from '../core/rules'
import { historyFor } from './service'
import { UciEngine } from './uci'

function movesOf(sans: string[]): MoveRecord[] {
  let fen = START_FEN
  return playLine(START_FEN, sans).map((move, index) => {
    const record: MoveRecord = {
      ply: index + 1,
      color: index % 2 === 0 ? 'w' : 'b',
      san: move.san,
      uci: move.uci,
      fenBefore: fen,
      fenAfter: move.fenAfter,
      legal: true,
      source: 'player',
      attempts: []
    }
    fen = move.fenAfter
    return record
  })
}

describe('historyFor', () => {
  it('gives the start and every move since, so the engine knows what has come up before', () => {
    const moves = movesOf(['Nf3', 'Nf6', 'Ng1', 'Ng8'])
    expect(historyFor({ fen: moves[3].fenAfter, moves })).toEqual({
      startFen: START_FEN,
      moves: ['g1f3', 'g8f6', 'f3g1', 'f6g8']
    })
  })

  it('has nothing to give before any move is played', () => {
    expect(historyFor({ fen: START_FEN, moves: [] })).toBeUndefined()
  })

  it('starts after the last illegal move, which an engine could not replay', () => {
    const [e4] = movesOf(['e4'])
    // Black's knight jumps from g8 to e4 against the rules, taking the pawn; then play goes on.
    const afterIllegal = forceMove(e4.fenAfter, { from: 'g8', to: 'e4' })!
    const illegal: MoveRecord = {
      ...e4,
      ply: 2,
      color: 'b',
      san: 'Ng8-e4',
      uci: 'g8e4',
      fenBefore: e4.fenAfter,
      fenAfter: afterIllegal,
      legal: false
    }
    const [d3] = playLine(afterIllegal, ['d3'])
    const next: MoveRecord = {
      ...e4,
      ply: 3,
      san: d3.san,
      uci: d3.uci,
      fenBefore: afterIllegal,
      fenAfter: d3.fenAfter
    }
    expect(historyFor({ fen: d3.fenAfter, moves: [e4, illegal, next] })).toEqual({
      startFen: afterIllegal,
      moves: ['d2d3']
    })
    // Straight after the illegal move there is nothing legal to replay yet.
    expect(historyFor({ fen: afterIllegal, moves: [e4, illegal] })).toBeUndefined()
  })
})

/**
 * A stand-in engine: Node running a few lines that speak just enough UCI. It writes every
 * command it is sent to a file, and answers a search unless told to stay silent.
 */
function fakeEngine(answerSearches: boolean): { script: string; log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'aichess-fake-engine-'))
  const log = join(dir, 'commands.txt')
  const script = join(dir, 'engine.js')
  writeFileSync(
    script,
    `
const fs = require('node:fs')
const readline = require('node:readline')
const log = ${JSON.stringify(log)}
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  fs.appendFileSync(log, line + '\\n')
  if (line === 'uci') console.log('id name Fake Engine\\nuciok')
  else if (line === 'isready') console.log('readyok')
  else if (line.startsWith('go') && ${answerSearches}) console.log('info depth 1 score cp 25\\nbestmove a2a3')
  else if (line === 'quit') process.exit(0)
})
`
  )
  return { script, log }
}

const started: UciEngine[] = []
afterEach(() => {
  for (const engine of started.splice(0)) engine.quit()
})

describe('what the engine is sent', () => {
  it('gets the position alone when there is no history', async () => {
    const { script, log } = fakeEngine(true)
    const engine = await UciEngine.start(process.execPath, {}, [script])
    started.push(engine)
    const found = await engine.search(START_FEN, { movetimeMs: 10 })
    expect(found).toMatchObject({ bestMove: 'a2a3', cp: 25, depth: 1 })
    expect(readFileSync(log, 'utf8')).toContain(`position fen ${START_FEN}\n`)
  })

  it('gets the starting position and the moves when there is a history', async () => {
    const { script, log } = fakeEngine(true)
    const engine = await UciEngine.start(process.execPath, {}, [script])
    started.push(engine)
    await engine.search('ignored when a history is given', { movetimeMs: 10 }, undefined, {
      startFen: START_FEN,
      moves: ['g1f3', 'g8f6']
    })
    expect(readFileSync(log, 'utf8')).toContain(`position fen ${START_FEN} moves g1f3 g8f6\n`)
  })
})

describe('an engine that does not finish a search', () => {
  it('is stopped for good, so its late answer cannot be taken for the next position’s', async () => {
    const { script } = fakeEngine(false)
    const engine = await UciEngine.start(process.execPath, {}, [script])
    started.push(engine)
    const before = UciEngine.searchGraceMs
    UciEngine.searchGraceMs = 200
    try {
      await expect(engine.search(START_FEN, { movetimeMs: 10 })).rejects.toThrow(
        'did not answer in time'
      )
    } finally {
      UciEngine.searchGraceMs = before
    }
    expect(engine.alive).toBe(false)
    // Whoever holds it sees it is gone and starts another; it will not search again.
    await expect(engine.search(START_FEN, { movetimeMs: 10 })).rejects.toThrow()
  })
})
