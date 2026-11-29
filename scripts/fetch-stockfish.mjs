// Downloads the latest official Stockfish for this computer into engines/ (which git ignores).
// Stockfish is free software under the GPL-3.0; it is run as a separate program.
//
//   npm run engine
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const RELEASE = 'https://api.github.com/repos/official-stockfish/Stockfish/releases/latest'
const dir = resolve('engines')

// From Stockfish 19 one download serves every processor of a kind, under a new name.
const wanted = {
  'win32-x64': /windows-x86-64.*\.zip$/,
  'win32-arm64': /windows-arm64.*\.zip$/,
  'linux-x64': /(linux|ubuntu)-x86-64.*\.tar(\.gz)?$/,
  'linux-arm64': /linux-arm64.*\.tar(\.gz)?$/,
  'darwin-arm64': /macos-(universal|m1).*\.tar(\.gz)?$/,
  'darwin-x64': /macos-(universal|x86-64).*\.tar(\.gz)?$/
}[`${process.platform}-${process.arch}`]
if (!wanted) {
  console.error(`No Stockfish download is known for ${process.platform} ${process.arch}.`)
  process.exit(1)
}

function findEngine(folder) {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) {
      const inside = findEngine(path)
      if (inside) return inside
    } else if (/^stockfish.*(\.exe)?$/i.test(name) && !/\.(zip|tar|txt|md|json)$/i.test(name)) {
      return path
    }
  }
  return null
}

// CI shares its address with many others, and GitHub answers only so many unnamed requests from one.
const token = process.env.GITHUB_TOKEN
const headers = {
  'user-agent': 'ai-chess-setup',
  ...(token ? { authorization: `Bearer ${token}` } : {})
}
const release = await (await fetch(RELEASE, { headers })).json()
const asset = (release.assets ?? []).find((a) => wanted.test(a.name))
if (!asset) {
  console.error(`The release ${release.tag_name ?? '?'} has no download matching ${wanted}.`)
  process.exit(1)
}

mkdirSync(dir, { recursive: true })
const archive = join(dir, asset.name)
if (existsSync(archive) && statSync(archive).size === asset.size) {
  console.log(`Using the ${asset.name} already downloaded`)
} else {
  console.log(`Downloading ${asset.name} (${Math.round(asset.size / 1e6)} MB) from ${release.name}`)
  const response = await fetch(asset.browser_download_url)
  if (!response.ok) {
    console.error(`The download failed: ${response.status}`)
    process.exit(1)
  }
  writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
}

const unpacked = join(dir, 'stockfish')
rmSync(unpacked, { recursive: true, force: true })
mkdirSync(unpacked)
// Windows 10 and later ship a tar that reads zip files too. It is named in full, because a
// Git Bash terminal puts a different tar first, and that one cannot.
const tar =
  process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe')
    : 'tar'
execFileSync(tar, ['-xf', archive, '-C', unpacked], { stdio: 'inherit' })
rmSync(archive)

const engine = findEngine(unpacked)
if (!engine || !existsSync(engine)) {
  console.error('The archive held no Stockfish program.')
  process.exit(1)
}
writeFileSync(
  join(dir, 'engine.json'),
  JSON.stringify(
    { name: release.name, path: engine.slice(dir.length + 1).replace(/\\/g, '/') },
    null,
    2
  )
)
console.log(`Ready: ${engine}`)
