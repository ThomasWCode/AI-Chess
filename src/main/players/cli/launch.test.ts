import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { quoteForCmd, resolveLaunch, shimTarget, type LaunchDeps } from './launch'
import { run } from './run'

/** A made-up Windows machine: these files exist, with this text in them. */
function machine(files: Record<string, string>, path = 'C:\\tools;C:\\npm'): LaunchDeps {
  const lower = new Map(Object.entries(files).map(([name, text]) => [name.toLowerCase(), text]))
  return {
    platform: 'win32',
    env: { Path: path, ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    exists: (name) => lower.has(name.toLowerCase()),
    read: (name) => lower.get(name.toLowerCase()) ?? ''
  }
}

const NPM_SHIM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  ')',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*'
].join('\r\n')

// Running a real .cmd file needs Windows; everything else is worked out from a made-up machine.
const onWindows = process.platform === 'win32' ? describe : describe.skip

describe('resolveLaunch on Windows', () => {
  it('starts a real program directly', () => {
    const deps = machine({ 'C:\\tools\\codex.exe': '' })
    expect(resolveLaunch('codex', ['exec', ''], deps)).toEqual({
      file: 'C:\\tools\\codex.exe',
      args: ['exec', '']
    })
  })

  it('prefers a real program to a script of the same name', () => {
    const deps = machine({ 'C:\\tools\\codex.cmd': NPM_SHIM, 'C:\\tools\\codex.exe': '' })
    expect(resolveLaunch('codex', [], deps).file).toBe('C:\\tools\\codex.exe')
  })

  it('reads an npm script and starts Node on the program it names', () => {
    const script = 'C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'
    const deps = machine({ 'C:\\npm\\codex.cmd': NPM_SHIM, [script]: '' })
    expect(resolveLaunch('codex', ['exec', '--json', '-'], deps)).toEqual({
      file: 'node',
      args: [script, 'exec', '--json', '-']
    })
  })

  it('uses the Node that sits beside the script when there is one', () => {
    const script = 'C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'
    const deps = machine({ 'C:\\npm\\codex.cmd': NPM_SHIM, [script]: '', 'C:\\npm\\node.exe': '' })
    expect(resolveLaunch('codex', [], deps).file).toBe('C:\\npm\\node.exe')
  })

  it('starts the program directly when the script names one', () => {
    const exe = 'C:\\npm\\vendor\\tool.exe'
    const deps = machine({ 'C:\\npm\\tool.cmd': '@"%~dp0\\vendor\\tool.exe" %*', [exe]: '' })
    expect(resolveLaunch('tool', ['a'], deps)).toEqual({ file: exe, args: ['a'] })
  })

  it('goes through the command interpreter for a script in some other shape', () => {
    const deps = machine({ 'C:\\tools\\odd.cmd': '@echo off\r\ncall something else' })
    const launch = resolveLaunch('odd', ['plain', 'two words', ''], deps)
    expect(launch.file).toBe('C:\\Windows\\System32\\cmd.exe')
    expect(launch.verbatim).toBe(true)
    expect(launch.args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
    expect(launch.args[3]).toContain('C:\\tools\\odd.cmd')
  })

  it('refuses to send text of more than one line through the command interpreter', () => {
    const deps = machine({ 'C:\\tools\\odd.cmd': '@echo off' })
    expect(() => resolveLaunch('odd', ['line one\nline two'], deps)).toThrow(/more than one line/)
  })

  it('leaves a program it cannot find alone, so the usual "not found" error is given', () => {
    expect(resolveLaunch('missing', ['x'], machine({}))).toEqual({ file: 'missing', args: ['x'] })
  })

  it('takes a path as given', () => {
    const deps = machine({ 'D:\\apps\\codex.exe': '' })
    expect(resolveLaunch('D:\\apps\\codex.exe', [], deps).file).toBe('D:\\apps\\codex.exe')
    expect(resolveLaunch('D:\\apps\\codex', [], deps).file).toBe('D:\\apps\\codex.exe')
  })
})

describe('resolveLaunch elsewhere', () => {
  it('changes nothing off Windows', () => {
    const deps: LaunchDeps = { platform: 'linux', env: {}, exists: () => true, read: () => '' }
    expect(resolveLaunch('codex', ['a'], deps)).toEqual({ file: 'codex', args: ['a'] })
  })
})

describe('shimTarget', () => {
  it('finds the program an npm script starts', () => {
    expect(shimTarget('C:\\npm\\codex.cmd', NPM_SHIM)).toBe(
      'C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'
    )
  })

  it('finds nothing in a script that starts nothing of its own', () => {
    expect(shimTarget('x.cmd', '@echo off\r\necho hello')).toBeNull()
  })
})

describe('quoteForCmd', () => {
  it('quotes and escapes what the command interpreter would act on', () => {
    expect(quoteForCmd('plain')).toBe('^^^"plain^^^"')
    expect(quoteForCmd('')).toBe('^^^"^^^"')
    expect(quoteForCmd('a&b')).toBe('^^^"a^^^&b^^^"')
  })
})

onWindows('a .cmd script really run on this computer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aichess-launch-'))
  // Prints the arguments it was given, as JSON.
  writeFileSync(join(dir, 'echo.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
  const awkward = [
    'exec',
    '',
    'two words',
    'a"quote',
    'back\\slash\\',
    'amp&pipe|caret^',
    '100%',
    '-'
  ]

  it('gets its arguments unchanged when it is an npm-style script', async () => {
    writeFileSync(join(dir, 'npmstyle.cmd'), '@ECHO off\r\nnode  "%~dp0\\echo.js" %*\r\n')
    const out = await run(join(dir, 'npmstyle.cmd'), awkward, { cwd: dir, input: '' })
    expect(JSON.parse(out.stdout)).toEqual(awkward)
  })

  it('gets its arguments unchanged through the command interpreter too', async () => {
    // Written so the launcher cannot read which program it starts.
    writeFileSync(
      join(dir, 'odd.cmd'),
      '@ECHO off\r\nSET here=%~dp0\r\nnode "%here%echo.js" %*\r\n'
    )
    const out = await run(join(dir, 'odd.cmd'), awkward, { cwd: dir, input: '' })
    expect(JSON.parse(out.stdout)).toEqual(awkward)
  })
})
