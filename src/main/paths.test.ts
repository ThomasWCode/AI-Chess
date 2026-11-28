import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { resolveDataDir } from './paths'

describe('resolveDataDir', () => {
  const base = { appPath: join('repo'), userData: join('profile') }

  it('uses data/ in the repository when run from source', () => {
    expect(resolveDataDir({ ...base, isPackaged: false })).toBe(join('repo', 'data'))
  })

  it("uses the app's own data folder when installed", () => {
    expect(resolveDataDir({ ...base, isPackaged: true })).toBe(join('profile', 'data'))
  })

  it('lets an override win', () => {
    expect(resolveDataDir({ ...base, isPackaged: true, override: join('elsewhere') })).toBe(
      join('elsewhere')
    )
  })
})
