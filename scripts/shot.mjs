// Opens the built app without showing its window, optionally clicks through to a
// section, and saves a screenshot. Build first: `npx electron-vite build`.
//
//   node scripts/shot.mjs <out.png> [section name to click] [--dark | --light]
import { _electron as electron } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const args = process.argv.slice(2)
const flags = args.filter((a) => a.startsWith('--'))
const [out, section] = args.filter((a) => !a.startsWith('--'))
if (!out) {
  console.error('usage: node scripts/shot.mjs <out.png> [section] [--dark | --light]')
  process.exit(2)
}

const env = { ...process.env, AI_CHESS_HIDDEN: '1' }
// A parent Electron (an editor, say) can leave this set, and it would make the app run as plain Node.
delete env.ELECTRON_RUN_AS_NODE

const app = await electron.launch({ args: ['.'], env })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.shell')
  if (flags.includes('--dark')) await page.emulateMedia({ colorScheme: 'dark' })
  if (flags.includes('--light')) await page.emulateMedia({ colorScheme: 'light' })
  if (section) await page.getByRole('button', { name: section, exact: true }).click()
  await page.waitForTimeout(400)
  mkdirSync(dirname(resolve(out)), { recursive: true })
  await page.screenshot({ path: out })
  console.log('saved', out)
} finally {
  await app.close()
}
