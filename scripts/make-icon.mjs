// Draws build/icon.svg as the PNG files the app and its installer use. Run it after changing
// the SVG. It opens the built app hidden, only as something that can draw an SVG.
//
//   npx electron-vite build
//   node scripts/make-icon.mjs
import { _electron as electron } from 'playwright-core'
import { copyFileSync, readFileSync } from 'node:fs'

const svg = readFileSync('build/icon.svg', 'utf8')
const env = { ...process.env, AI_CHESS_HIDDEN: '1', AI_CHESS_E2E: '1' }
delete env.ELECTRON_RUN_AS_NODE

const app = await electron.launch({ args: ['.'], env })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.shell')
  await page.setViewportSize({ width: 600, height: 600 })
  await page.evaluate((source) => {
    document.body.innerHTML = ''
    document.body.style.background = 'transparent'
    document.documentElement.style.background = 'transparent'
    const image = document.createElement('img')
    image.src = `data:image/svg+xml;base64,${btoa(source)}`
    image.style.cssText = 'position:fixed;left:0;top:0;width:512px;height:512px'
    document.body.append(image)
    return image.decode()
  }, svg)
  // One pixel of picture for each pixel of the SVG, whatever the screen's scaling.
  await page.screenshot({
    path: 'build/icon.png',
    clip: { x: 0, y: 0, width: 512, height: 512 },
    omitBackground: true,
    scale: 'css'
  })
} finally {
  await app.close()
}
copyFileSync('build/icon.png', 'resources/icon.png')
console.log('wrote build/icon.png and resources/icon.png')
