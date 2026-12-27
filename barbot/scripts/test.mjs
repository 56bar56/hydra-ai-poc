// Vitest fails to start on Windows when the folder path has a lowercase drive letter
// ("c:\"), which VS Code terminals often use. Start it from the canonical path instead.
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = realpathSync
  .native(fileURLToPath(new URL('..', import.meta.url)))
  .replace(/^[a-z]:/, (drive) => drive.toUpperCase())
process.chdir(root)
process.argv.splice(2, 0, 'run')
await import(pathToFileURL(join(root, 'node_modules/vitest/vitest.mjs')).href)
