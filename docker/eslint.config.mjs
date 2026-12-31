// For docker/lint.sh. This folder has no packages of its own, so the rules come from the agent's.
import { createRequire } from 'node:module'

const js = createRequire(new URL('../agent/package.json', import.meta.url))('@eslint/js')
const names = 'process console fetch URL URLSearchParams FormData Blob Buffer AbortSignal setTimeout clearTimeout WebSocket'

export default [
  js.configs.recommended,
  { languageOptions: { globals: Object.fromEntries(names.split(' ').map((name) => [name, 'readonly'])) } },
]
