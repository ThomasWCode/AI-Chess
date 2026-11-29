// Drives the built app end to end with its window hidden, using a scripted stand-in model, and
// checks what is on screen at each step. No real model is called and nothing is spent.
// Build first: `npx electron-vite build`.
//
//   node scripts/e2e.mjs [folder for screenshots]
import { _electron as electron } from 'playwright-core'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const shots = process.argv[2] ? resolve(process.argv[2]) : null
if (shots) mkdirSync(shots, { recursive: true })

const env = {
  ...process.env,
  // On a runner the screen is a pretend one, and a window that is not on it cannot be photographed.
  AI_CHESS_HIDDEN: process.env.CI ? '' : '1',
  AI_CHESS_E2E: '1',
  AI_CHESS_DATA_DIR: mkdtempSync(join(tmpdir(), 'aichess-e2e-'))
}
// A parent Electron (an editor, say) can leave this set, and it would make the app run as plain Node.
delete env.ELECTRON_RUN_AS_NODE

// A Linux runner does not give Electron's sandbox the permissions it wants, and has no graphics card.
const runner = process.env.CI ? ['--no-sandbox', '--disable-gpu'] : []
const app = await electron.launch({ args: [...runner, '.'], env })
const page = await app.firstWindow()
await page.waitForSelector('.shell')
await page.setViewportSize({ width: 1280, height: 860 })

let step = 0
const failures = []
async function check(name, test) {
  step++
  try {
    await test()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures.push(name)
    console.log(`FAIL ${name}\n     ${String(error.message ?? error).split('\n')[0]}`)
  }
  if (shots) {
    const file = `${String(step).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
    // A picture that cannot be taken is no reason to stop checking.
    await page.screenshot({ path: join(shots, file) }).catch((error) => {
      console.log(`     no picture: ${String(error.message ?? error).split('\n')[0]}`)
    })
  }
}

const scripted = (script) => ({
  route: 'anthropic-api',
  model: `script:${script}`,
  effort: 'low',
  infoLevel: 'board+legal'
})
const start = (config) =>
  page.evaluate(
    (c) =>
      window.api.startGame({
        illegalPolicy: { mode: 'ask' },
        commentary: false,
        stepMode: false,
        maxPlies: 400,
        ...c
      }),
    config
  )
const text = (selector) => page.locator(selector).first().innerText()

/** Starts a game held at its first move until the window is showing it. */
async function watchFromTheStart(config) {
  const begun = await start({ ...config, stepMode: true })
  if (!begun.ok) throw new Error(`the game did not start: ${begun.error}`)
  await page.reload()
  await page.waitForSelector('.game')
  await page.evaluate(
    (id) => window.api.gameAction(id, { type: 'set-step-mode', on: false }),
    begun.value
  )
}

/** Waits for the game being watched to end, and goes back from its result to its moves. */
async function gameOver(timeout = 30000) {
  await page.getByRole('button', { name: 'New game' }).waitFor({ timeout })
  await page.getByRole('tab', { name: 'Moves' }).click()
}

/** Ends the game being played, with one of the choices in its menu. */
async function endGame(choice) {
  await page.getByRole('button', { name: 'End the game…' }).click()
  await page.getByRole('menuitem', { name: choice }).click()
}

/** Fails unless the whole of the game screen is inside the window, whatever is open on it. */
async function checkFits(when) {
  const problem = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect()
    const side = box('.game-side')
    if (side.right > innerWidth) return `the side column ends at ${side.right} of ${innerWidth}`
    const main = document.querySelector('.page')
    if (main.scrollWidth > main.clientWidth) return 'the page can be scrolled sideways'
    const plates = [...document.querySelectorAll('.plate')].map((p) => p.getBoundingClientRect())
    const low = Math.max(...plates.map((plate) => plate.bottom))
    const first = Math.min(...plates.map((plate) => plate.bottom))
    const panel = box('.side-panel')
    if (panel.top < first) return 'the upper plate runs over the tabs'
    if (low > side.bottom + 1 || side.bottom > innerHeight) return 'the lower plate is cut off'
    for (const button of document.querySelectorAll('.game-controls button')) {
      const b = button.getBoundingClientRect()
      if (b.right > innerWidth || b.bottom > innerHeight || b.left < 0 || b.top < 0) {
        return `the button "${button.textContent}" is outside the window`
      }
    }
    return null
  })
  if (problem) throw new Error(`${when}: ${problem}`)
}

/** Clicks a square of the board, with White at the bottom. */
async function clickSquare(square) {
  const box = await page.locator('.board-host').boundingBox()
  const size = box.width / 8
  const file = 'abcdefgh'.indexOf(square[0])
  const rank = Number(square[1])
  await page.mouse.click(box.x + (file + 0.5) * size, box.y + (8 - rank + 0.5) * size)
}

try {
  await check('the setup screen offers both seats', async () => {
    await page.waitForSelector('.setup')
    if ((await page.locator('.seat-picker').count()) !== 2)
      throw new Error('expected two seat pickers')
    await page.getByRole('button', { name: 'Start game' }).waitFor()
  })

  // White's first answer is illegal (the queen is blocked), so the game pauses for a decision.
  const started = await start({
    white: scripted('Qh5'),
    black: scripted(''),
    stepMode: false,
    maxPlies: 6
  })
  if (!started.ok) throw new Error(`the game did not start: ${started.error}`)
  await page.reload()
  await page.waitForSelector('.game')

  await check('an illegal move pauses the game and is shown', async () => {
    await page.waitForSelector('.illegal')
    if ((await text('.illegal-move')) !== 'Qh5') throw new Error('the illegal move is not shown')
    if (!(await text('.illegal-reading')).includes('d1 to h5'))
      throw new Error('the reading is not shown')
    if (!(await text('.game-status-line')).includes('illegal move'))
      throw new Error('the status does not say so')
  })

  await check('ask again gets a legal move and the game goes on', async () => {
    await page.getByRole('button', { name: 'Ask again' }).click()
    await page.waitForSelector('.sheet-move')
    await page.waitForFunction(() => document.querySelectorAll('.sheet-move').length >= 2)
    if ((await page.locator('.illegal').count()) !== 0)
      throw new Error('the illegal panel is still showing')
  })

  await check('the game ends at the move cap and offers a new game', async () => {
    await gameOver()
    if (!(await text('.game-status-line')).includes('Draw')) throw new Error('no result is shown')
    if ((await page.locator('.sheet-move').count()) !== 6)
      throw new Error('expected six moves on the sheet')
  })

  await check('clicking a move shows that position and what the model wrote', async () => {
    await page.locator('.sheet-move').first().click()
    // The board slides its pieces to the earlier position; a piece on a3 means it has got there.
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.board piece')].some((piece) => piece.cgKey === 'a3')
    )
    await page.getByRole('tab', { name: 'Thinking' }).click()
    const card = page.locator('.card[data-shown]')
    if (!(await card.textContent()).includes('Illegal answer 1: Qh5')) {
      throw new Error('the card does not list the illegal answer')
    }
    if ((await page.locator('.thinking .card').count()) !== 6) {
      throw new Error('there is not a card for each move')
    }
  })

  await check('a card says what the model was sent, and the whole conversation opens', async () => {
    await page.locator('.card[data-shown] summary', { hasText: 'What it was sent' }).click()
    await page.waitForSelector('.card[data-shown] .card-sent')
    const sent = await page.locator('.card[data-shown] .card-sent').textContent()
    if (!sent.includes('No moves have been played yet.') || !sent.includes('asking again')) {
      throw new Error('what it was sent is not whole')
    }
    await page.getByRole('button', { name: 'White’s whole conversation' }).click()
    await page.getByRole('heading', { name: /The whole conversation with/ }).waitFor()
    await page.waitForSelector('.talk-line')
    const first = await page.locator('.talk-line').first().textContent()
    if (!first.includes('Its instructions') || !first.includes('You are playing a game of chess')) {
      throw new Error('it does not start with the instructions')
    }
    await page.locator('.talk').getByRole('button', { name: 'Close' }).click()
    // The tabs by keyboard.
    await page.getByRole('tab', { name: 'Thinking' }).focus()
    await page.keyboard.press('ArrowLeft')
    if ((await page.getByRole('tab', { name: 'Moves' }).getAttribute('aria-selected')) !== 'true') {
      throw new Error('the arrow keys do not move between the tabs')
    }
  })

  await check('the step buttons and the arrow keys walk through the moves', async () => {
    const shown = () => page.locator('.sheet-move[aria-current]').innerText()
    await page.getByRole('button', { name: 'End', exact: true }).click()
    const last = await shown()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    if ((await shown()) === last) throw new Error('Back did not move')
    await page.keyboard.press('ArrowRight')
    if ((await shown()) !== last) throw new Error('the right arrow did not move forward')
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    if ((await page.locator('.sheet-move[aria-current]').count()) !== 0) {
      throw new Error('Start did not go to the starting position')
    }
  })

  await check('the result is shown as the game ends, and can be gone back to', async () => {
    await page.getByRole('tab', { name: 'Result' }).click()
    // The ratings are worked out when they are asked for, and come a moment after the rest.
    await page.locator('.result dt', { hasText: 'Rating' }).first().waitFor()
    const card = await page.locator('.result').textContent()
    for (const part of [
      'Draw at the move cap',
      'Counts for ratings',
      'Illegal answers',
      'Rating'
    ]) {
      if (!card.includes(part)) throw new Error(`the result does not say "${part}"`)
    }
    await page.getByRole('button', { name: 'Save as PGN…' }).waitFor()
    await page.getByRole('tab', { name: 'Moves' }).click()
  })

  // A game whose rule for illegal answers is changed while one is waiting.
  await page.getByRole('button', { name: 'New game' }).click()
  const ruled = await start({ white: scripted('Qh5|Qh6|Qh7|Qh8'), black: scripted('') })
  if (!ruled.ok) throw new Error(`the game with a new rule did not start: ${ruled.error}`)
  await page.reload()
  await page.waitForSelector('.illegal')

  await check('the rule for illegal answers can be changed mid-game', async () => {
    if ((await text('.rail-live')) !== 'Needs you') {
      throw new Error('the rail does not say that the game needs the admin')
    }
    // Going between the tabs while it is played does not keep the result from opening at its end.
    await page.getByRole('tab', { name: 'Thinking' }).click()
    await page.getByRole('spinbutton', { name: 'Times to ask again' }).fill('2')
    await page.getByRole('button', { name: 'Do that' }).click()
    await page.getByRole('button', { name: 'New game' }).waitFor({ timeout: 20000 })
    if (!(await text('.game-status-line')).includes('forfeit')) {
      throw new Error('the game was not forfeited by the new rule')
    }
    // The result opens by itself as a game being watched ends.
    if ((await page.locator('.result').count()) !== 1) throw new Error('no result is shown')
  })

  // A second game: let the illegal move stand.
  await page.getByRole('button', { name: 'New game' }).click()
  const second = await start({ white: scripted('Qh5'), black: scripted(''), maxPlies: 2 })
  if (!second.ok) throw new Error(`the second game did not start: ${second.error}`)
  await page.reload()
  await page.waitForSelector('.illegal')

  await check(
    'play it anyway lets the illegal move stand and the game no longer counts',
    async () => {
      await page.getByRole('button', { name: 'Play it anyway' }).click()
      await gameOver()
      if ((await page.locator('.sheet-move[data-illegal]').count()) !== 1) {
        throw new Error('the illegal move is not marked on the sheet')
      }
      if (!(await text('.game-status')).includes('An illegal move was let stand')) {
        throw new Error('the game is not marked as not counting')
      }
    }
  )

  // A third game: pause, step, force a move, end it by hand.
  await page.getByRole('button', { name: 'New game' }).click()
  const third = await start({ white: scripted(''), black: scripted(''), stepMode: true })
  if (!third.ok) throw new Error(`the third game did not start: ${third.error}`)
  await page.reload()
  await page.waitForSelector('.game')

  await check('step mode waits, and one step plays one move', async () => {
    await page.getByRole('button', { name: 'Play one move' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.sheet-move').length === 1)
    await page.getByRole('button', { name: 'Play one move' }).waitFor()
  })

  await check('a model can be talked to aside, without touching its game', async () => {
    await page.getByRole('button', { name: 'Talk' }).first().click()
    await page.getByRole('textbox', { name: /Message to/ }).fill('Why that move?')
    await page.getByRole('button', { name: 'Send' }).click()
    await page.waitForSelector('.chat-line[data-from="model"]')
    if (!(await text('.chat-line[data-from="model"]')).includes('A scripted reply')) {
      throw new Error('the reply is not shown')
    }
    await page.getByRole('button', { name: 'What is your plan?' }).click()
    await page.waitForFunction(
      () => document.querySelectorAll('.chat-line[data-from="model"]').length === 2
    )
    await page.getByRole('tab', { name: 'Moves' }).click()
    if ((await page.locator('.sheet-move').count()) !== 1)
      throw new Error('the moves did not come back')
  })

  await check('the admin can move a piece against the rules', async () => {
    await page.getByRole('button', { name: 'Move for Black' }).click()
    await clickSquare('b8')
    await clickSquare('b4')
    await page.waitForFunction(() => document.querySelectorAll('.sheet-move').length === 2)
    if ((await text('.sheet-move[data-illegal]')) !== 'Nb8-b4') {
      throw new Error('the forced illegal move is not on the sheet')
    }
  })

  await check('leaving step mode lets the game play on by itself', async () => {
    await page.getByRole('button', { name: 'Play on without stopping' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.sheet-move').length >= 5)
    await page.getByRole('button', { name: 'Pause' }).waitFor()
  })

  await check('a game that has stopped counting says so while it is played', async () => {
    if (!(await text('.game-status')).includes('Does not count for ratings')) {
      throw new Error('it is not said until the game is over')
    }
  })

  await check('the keys step, pause, flip the board and list themselves', async () => {
    await page.keyboard.press('Escape')
    await page.locator('.game-status-line').click()
    await page.keyboard.press(' ')
    await page.getByRole('button', { name: 'Resume' }).waitFor()
    await page.keyboard.press('Home')
    if ((await page.locator('.sheet-move[aria-current]').count()) !== 0) {
      throw new Error('Home did not go to the start')
    }
    await page.getByText('Looking at the start.').waitFor()
    await page.keyboard.press('ArrowRight')
    await page.getByText('Looking at move 1.').waitFor()
    await page.keyboard.press('Escape')
    if ((await page.locator('.game-back-live').count()) !== 0) {
      throw new Error('Escape did not go back to the live position')
    }
    const top = await text('.plate')
    await page.keyboard.press('f')
    if ((await text('.plate')) === top) throw new Error('F did not turn the board round')
    await page.keyboard.press('f')
    await page.keyboard.press('e')
    if ((await page.locator('.evalbar').count()) !== 0) throw new Error('E did not hide the bar')
    await page.keyboard.press('e')
    const before = await page.locator('.sheet-move').count()
    await page.keyboard.press('n')
    await page.waitForFunction(
      (n) => document.querySelectorAll('.sheet-move').length === n + 1,
      before
    )
    await page.keyboard.press('?')
    await page.getByRole('heading', { name: 'Keys' }).waitFor()
    await page.getByRole('button', { name: 'Close' }).click()
  })

  await check('the admin can end the game with a result', async () => {
    const menu = page.getByRole('button', { name: 'End the game…' })
    await menu.click()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Escape')
    if ((await page.getByRole('menu').count()) !== 0) throw new Error('Escape left the menu open')
    if (!(await menu.evaluate((button) => button === document.activeElement))) {
      throw new Error('the focus did not go back to the button')
    }
    await endGame('White wins')
    await page.getByRole('button', { name: 'New game' }).waitFor()
    if (!(await text('.game-status')).includes('Does not count for ratings')) {
      throw new Error('the game is not marked as not counting')
    }
  })

  // A game that may spend no more than three answers cost.
  await page.getByRole('button', { name: 'New game' }).click()
  const thrifty = await start({
    white: scripted(''),
    black: scripted(''),
    maxPlies: 6,
    budgetUsd: 0.0012
  })
  if (!thrifty.ok) throw new Error(`the capped game did not start: ${thrifty.error}`)
  await page.reload()
  await page.waitForSelector('.game')

  await check('a game stops at its spending cap, and goes on when it is raised', async () => {
    const raise = page.getByRole('spinbutton', { name: /Raise the cap/ })
    await raise.waitFor({ timeout: 20000 })
    if (!(await text('.game-status-line')).includes('The spending cap of $0.0012 was reached')) {
      throw new Error('the status does not say so')
    }
    if ((await page.locator('.sheet-move').count()) !== 3) {
      throw new Error('it did not stop when it had spent its cap')
    }
    if (!(await text('.game-top')).includes('of $0.0012')) {
      throw new Error('the top line does not show the cap')
    }
    if ((await text('.rail-live')) !== 'Needs you') throw new Error('the rail does not say so')
    await raise.fill('1')
    await page.getByRole('button', { name: 'Carry on' }).click()
    await gameOver()
    if ((await page.locator('.sheet-move').count()) !== 6) throw new Error('it did not go on')
    if (await page.getByText('Does not count for ratings').count()) {
      throw new Error('pausing stopped the game counting')
    }
  })

  // A model that plays blind and has forgotten its own first move.
  await page.getByRole('button', { name: 'New game' }).click()
  const forgetful = await start({
    white: {
      ...scripted('fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR|e4|wait'),
      infoLevel: 'blind'
    },
    black: scripted('e5')
  })
  if (!forgetful.ok) throw new Error(`the blind game did not start: ${forgetful.error}`)
  await page.reload()
  await page.waitForSelector('.game')

  await check('a model playing blind can be asked where it thinks the pieces are', async () => {
    await page.waitForFunction(() => document.querySelectorAll('.sheet-move').length === 2)
    // Not while it thinks: its answer could reach its memory before the board.
    const name = 'Ask where it thinks the pieces are'
    const ask = page.getByRole('button', { name })
    await page.getByRole('button', { name, disabled: true }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: 'Stop waiting' }).click()
    await page.getByRole('button', { name: 'Resume' }).waitFor()
    await ask.click()
    await page.waitForSelector('.card-recall')
    const card = await page.locator('.card-recall').textContent()
    if (!card.includes('4 squares wrong')) throw new Error(`the card says "${card}"`)
    if (!card.includes('e4: it believes nothing, and there is a white pawn')) {
      throw new Error('the card does not say what is wrong')
    }
    if ((await text('.game-status')).includes('Does not count')) {
      throw new Error('asking stopped the game counting')
    }
    await page.getByRole('button', { name: 'Show what it believes' }).click()
    await page.waitForFunction(
      () => document.querySelectorAll('.board square.believed-wrong').length === 4
    )
    // The two pawns it believes are still at home, drawn faintly.
    await page.waitForFunction(
      () => document.querySelectorAll('.board cg-auto-pieces piece.pawn').length === 2
    )
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.board square.believed-wrong'))
    await page.getByRole('tab', { name: 'Moves' }).click()
  })
  await endGame('No result')

  // A game in which a model thinks for as long as it is left to.
  await page.getByRole('button', { name: 'New game' }).click()
  const waiting = await start({ white: scripted('wait'), black: scripted('wait') })
  if (!waiting.ok) throw new Error(`the waiting game did not start: ${waiting.error}`)
  await page.reload()
  await page.waitForSelector('.game')

  await check('what a model says is shown as it thinks, and goes when it is stopped', async () => {
    await page.getByRole('tab', { name: 'Thinking' }).click()
    await page.waitForFunction(
      () =>
        document.querySelector('.card-live .card-thinking')?.textContent ===
        'The centre first, and then the knights.'
    )
    // It is still all there for someone who comes to it later.
    await page.reload()
    await page.waitForFunction(
      () =>
        document.querySelector('.card-live .card-thinking')?.textContent ===
        'The centre first, and then the knights.'
    )
    await page.getByRole('button', { name: 'Stop waiting' }).click()
    await page.getByRole('button', { name: 'Resume' }).waitFor()
    if ((await page.locator('.card-live').count()) !== 0) {
      throw new Error('the thinking of a stopped request is still showing')
    }
    await page.getByRole('button', { name: 'Resume' }).click()
    await page.locator('.card-live').waitFor()
    await page.getByRole('tab', { name: 'Moves' }).click()
  })

  await check('the game screen fits its window at every size, with its menu open too', async () => {
    for (const [width, height] of [
      [980, 640],
      [1100, 700],
      [1280, 720],
      [1366, 768],
      [1280, 860]
    ]) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(150)
      await checkFits(`${width} by ${height}`)
      await page.getByRole('button', { name: 'End the game…' }).click()
      await checkFits(`${width} by ${height} with the menu open`)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Move for White' }).click()
      await checkFits(`${width} by ${height} while moving a piece`)
      await page.getByRole('button', { name: 'Cancel the move' }).click()
    }
  })
  await endGame('No result')

  // A fourth game: a person plays White against the random mover.
  await page.getByRole('button', { name: 'New game' }).click()
  const fourth = await start({
    white: { route: 'human', name: 'Tester' },
    black: { route: 'random' },
    maxPlies: 2
  })
  if (!fourth.ok) throw new Error(`the fourth game did not start: ${fourth.error}`)
  await page.reload()
  await page.waitForSelector('.game')

  await check('a person can move on the board, and only within the rules', async () => {
    // A knight cannot reach e5 from g1: the board refuses and nothing is played.
    await clickSquare('g1')
    await clickSquare('e5')
    await page.waitForTimeout(300)
    if ((await page.locator('.sheet-move').count()) !== 0)
      throw new Error('an illegal move was accepted')
    if ((await text('.game-status-line')) !== 'Your move') {
      throw new Error('a person is not told that it is their move')
    }
    await clickSquare('e2')
    await page.waitForFunction(() => {
      const squares = [...document.querySelectorAll('.board square.move-dest')]
      return (
        squares.length === 2 &&
        squares.every((square) => getComputedStyle(square).backgroundImage !== 'none')
      )
    })
    await clickSquare('e4')
    await gameOver()
    if ((await text('.sheet-move')) !== 'e4') throw new Error('the move is not on the sheet')
    if ((await page.locator('.sheet-move').count()) !== 2) throw new Error('the reply is missing')
  })

  // The library: every game played above is there.
  await check('the library lists the games, and one opens for replay', async () => {
    await page.getByRole('button', { name: 'Library', exact: true }).click()
    await page.waitForSelector('.library-table')
    const rows = await page.locator('.library-table tbody tr').count()
    if (rows !== 8) throw new Error(`expected eight games in the library, found ${rows}`)
    await page.locator('.library-table tbody tr').first().click()
    await page.getByRole('button', { name: 'Back to the library' }).waitFor()
    if ((await page.locator('.sheet-move').count()) !== 2)
      throw new Error('the replay has no moves')
  })

  await check('a game can be deleted from the library', async () => {
    await page.getByRole('button', { name: 'Delete…' }).click()
    await page.getByRole('button', { name: 'Delete this game for good' }).click()
    await page.waitForSelector('.library-table')
    const rows = await page.locator('.library-table tbody tr').count()
    if (rows !== 7) throw new Error(`expected seven games left, found ${rows}`)
  })

  // A series: two competitors, two games, played without anyone watching.
  const series = await page.evaluate(
    (competitors) =>
      window.api.startSeries({
        name: 'End-to-end series',
        competitors,
        gamesPerPairing: 2,
        illegalRetries: 1,
        commentary: false,
        maxPlies: 6
      }),
    [scripted(''), { route: 'random' }]
  )
  if (!series.ok) throw new Error(`the series did not start: ${series.error}`)

  await check('a series plays its games and keeps the score', async () => {
    await page.getByRole('button', { name: 'Series', exact: true }).click()
    await page.getByRole('button', { name: 'End-to-end series' }).click()
    await page.waitForFunction(
      () => document.querySelector('.series-status')?.getAttribute('data-status') === 'finished',
      null,
      { timeout: 30000 }
    )
    if (!(await text('.series-status')).includes('2 of 2 games played')) {
      throw new Error('the series does not say both games were played')
    }
    // Two competitors in the standings, two games in the list.
    if ((await page.locator('.series-table').first().locator('tbody tr').count()) !== 2) {
      throw new Error('the standings do not list both competitors')
    }
    if ((await page.locator('.series-table').nth(1).locator('tbody tr').count()) !== 2) {
      throw new Error('the games are not listed')
    }
  })

  await check('a game of a series opens for replay, and the form for a new one opens', async () => {
    await page.locator('.series-table').nth(1).locator('tbody tr').first().click()
    await page.getByRole('button', { name: 'Back to the library' }).click()
    // Coming back to Series shows the list of them again.
    await page.getByRole('button', { name: 'Series', exact: true }).click()
    await page.getByRole('button', { name: 'New series' }).click()
    await page.getByRole('button', { name: 'Add a competitor' }).click()
    // Waited for, since the form redraws a moment after the click.
    await page.waitForFunction(() => document.querySelectorAll('.series-seat').length === 3)
    await page.getByRole('button', { name: 'Cancel' }).click()
  })

  await check('the rankings list the competitors, and one opens to its figures', async () => {
    await page.getByRole('button', { name: 'Rankings', exact: true }).click()
    await page.waitForSelector('.rank-table')
    // The scripted model and the random mover have rated games from the series above.
    if ((await page.locator('.rank-table tbody tr').count()) < 2) {
      throw new Error('the rankings do not list the competitors')
    }
    await page.locator('.rank-table tbody tr').first().click()
    await page.waitForSelector('.rank-detail')
    if (!(await text('.rank-detail')).includes('Rated games'))
      throw new Error('no figures are shown')
  })

  await check('a game can start from a typed-in position, and a bad one is refused', async () => {
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    // The last game played is still on show: leave it for the form.
    await page.getByRole('button', { name: 'New game' }).click()
    await page.waitForSelector('.setup')
    // Two random movers, so no model is called.
    await page.locator('.seat-picker').nth(0).locator('select').first().selectOption('random')
    await page.locator('.seat-picker').nth(1).locator('select').first().selectOption('random')
    await page.getByRole('radio', { name: /From a position/ }).check()
    const fen = page.getByRole('textbox', { name: 'Starting position as FEN' })
    await fen.fill('this is not a position')
    await page.getByRole('button', { name: 'Start game' }).click()
    await page.waitForSelector('.setup-error')
    if (!(await text('.setup-error')).includes('starting position')) {
      throw new Error('the bad position was not refused in words')
    }
    // King and pawn against king: the game starts from there. Step mode holds it at the
    // start, since two random movers would otherwise be done before it could be looked at.
    await fen.fill('8/8/4k3/8/8/4K3/4P3/8 w - - 0 1')
    await page.getByRole('checkbox', { name: /Step mode/ }).check()
    await page.getByRole('button', { name: 'Start game' }).click()
    await page.waitForSelector('.game')
    // Three pieces on the board (the board library also keeps one hidden piece of its own).
    await page.waitForFunction(
      () => document.querySelectorAll('.board piece:not(.ghost)').length === 3
    )
    await endGame('No result')
    await page.getByRole('button', { name: 'New game' }).click()
  })

  await check('a game can start after an opening', async () => {
    await page.getByRole('radio', { name: /After an opening/ }).check()
    await page.getByRole('combobox', { name: 'Opening' }).selectOption('Italian Game')
    await page.getByRole('button', { name: 'Start game' }).click()
    await page.waitForSelector('.game')
    // The Italian Game here is eight half-moves, all marked as the opening.
    await page.waitForFunction(
      () => document.querySelectorAll('.sheet-move[data-opening]').length === 8
    )
    await endGame('No result')
    await page.getByRole('button', { name: 'New game' }).click()
    // Left as it was found, for whatever runs next.
    await page.getByRole('radio', { name: /The usual starting position/ }).check()
    await page.getByRole('checkbox', { name: /Step mode/ }).uncheck()
  })

  await check('settings can be changed and are remembered', async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.waitForSelector('.settings')
    const time = page.getByRole('spinbutton', {
      name: 'Milliseconds the engine looks at each position'
    })
    await time.fill('250')
    await page.getByRole('button', { name: 'Add a price' }).click()
    await page.getByRole('textbox', { name: 'Model id' }).fill('script:')
    await page.getByRole('spinbutton', { name: 'Input price', exact: true }).fill('3')
    await page.getByRole('spinbutton', { name: 'Output price', exact: true }).fill('9')
    await page.getByRole('button', { name: 'Save settings' }).click()
    await page.getByText('Saved. They apply from the next game.').waitFor()
    const stored = await page.evaluate(() => window.api.getSettings())
    if (stored.settings.analysisMs !== 250) throw new Error('the engine time was not saved')
    if (stored.settings.prices[0]?.model !== 'script:') throw new Error('the price was not saved')
    // Leaving the page and coming back shows what was saved.
    await page.getByRole('button', { name: 'Library', exact: true }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    if ((await time.inputValue()) !== '250') throw new Error('the saved setting is not shown')
  })

  // The engine is downloaded separately, so these run only where it is installed.
  const routes = await page.evaluate(() => window.api.getRouteStatus())
  if (routes.engine.found) {
    // The new-game form is on show; the game is started behind it and found on reload.
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    const fifth = await start({
      white: { route: 'stockfish', elo: routes.engine.eloMin, moveTimeMs: 100 },
      black: scripted(''),
      maxPlies: 8
    })
    if (!fifth.ok) throw new Error(`the engine game did not start: ${fifth.error}`)
    await page.reload()
    await page.waitForSelector('.game')

    await check('the engine plays, and judges every move', async () => {
      await gameOver()
      // The verdicts arrive a little after the moves.
      await page.waitForFunction(
        () => document.querySelector('.evalbar-label')?.textContent !== '',
        null,
        {
          timeout: 30000
        }
      )
      await page.waitForSelector('.evalgraph')
      await page.locator('.sheet-move').nth(1).click()
      await page.waitForSelector('.detail-verdict')
      // A figure comes from the first glance, and the accuracy from the proper look after it.
      await page.waitForFunction(
        () => document.querySelector('.plate-facts')?.textContent.includes('Accuracy'),
        null,
        { timeout: 30000 }
      )
    })

    await check('the engine’s view can be hidden', async () => {
      await page.getByRole('button', { name: 'Engine', exact: true }).click()
      if ((await page.locator('.evalbar, .evalgraph, .detail-verdict').count()) !== 0) {
        throw new Error('the engine’s view is still showing')
      }
      await page.getByRole('button', { name: 'Engine', exact: true }).click()
      await page.waitForSelector('.evalbar')
    })

    await page.getByRole('button', { name: 'New game' }).click()
    await watchFromTheStart({
      white: { route: 'random' },
      black: { route: 'random' },
      maxPlies: 60
    })

    await check('the bar is never empty in a fast game, and the engine catches up', async () => {
      await gameOver()
      await page.waitForFunction(() => document.querySelectorAll('.sheet-move').length === 60)
      for (let i = 0; i < 10; i++) {
        if ((await page.locator('.evalbar[data-unknown]').count()) !== 0) {
          throw new Error('the bar is empty')
        }
        await page.waitForTimeout(50)
      }
      await page.waitForFunction(() => !document.querySelector('.game-behind'), null, {
        timeout: 120000
      })
      await page.waitForFunction(
        () => document.querySelectorAll('.evalgraph .evalgraph-white').length === 1
      )
    })

    await page.getByRole('button', { name: 'New game' }).click()
    await watchFromTheStart({ white: scripted('f3|g4'), black: scripted('e5|Qh4') })

    await check('a move the engine marks down says why', async () => {
      await gameOver()
      await page.locator('.sheet-move', { hasText: 'g4' }).click()
      await page.waitForSelector('.detail-why', { timeout: 30000 })
      const why = await text('.detail-why')
      if (why !== 'It allows mate in 1: Qh4#.') throw new Error(`it says "${why}"`)
      if (!(await text('.detail-verdict')).includes('A blunder')) {
        throw new Error('it is not called a blunder')
      }
    })

    await check('the engine’s line plays on the board, and goes back to the game', async () => {
      await page.locator('.why-move', { hasText: 'Qh4#' }).click()
      await page.getByText('not the game').waitFor()
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.board piece.queen.black')].some((p) => p.cgKey === 'h4')
      )
      await page.keyboard.press('Escape')
      if ((await page.locator('.game-line').count()) !== 0)
        throw new Error('Escape did not go back')
      // The engine's choice is an arrow on the board, and goes with the engine's view.
      await page.locator('.sheet-move', { hasText: 'f3' }).click()
      await page.waitForFunction(() => document.querySelector('.board .cg-shapes g line'))
      await page.keyboard.press('e')
      await page.waitForFunction(() => !document.querySelector('.board .cg-shapes g line'))
      await page.keyboard.press('e')
    })
  } else {
    console.log('skip the engine checks: no engine is installed (npm run engine)')
  }
} finally {
  await app.close()
}

if (failures.length) {
  console.log(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log('\nAll checks passed')
