import { join } from 'path'

/**
 * Where games and the database are kept: `data/` in the repository when run from source
 * (so game files can be committed), the app's own data folder when installed.
 */
export function resolveDataDir(opts: {
  isPackaged: boolean
  appPath: string
  userData: string
  override?: string
}): string {
  if (opts.override) return opts.override
  return opts.isPackaged ? join(opts.userData, 'data') : join(opts.appPath, 'data')
}
