import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'BARBOT_')
  const token = env.BARBOT_API_TOKEN
  if (command === 'serve' && mode !== 'test' && !token) {
    throw new Error('Copy .env.example to .env.local and set BARBOT_API_TOKEN to the LIBRARY_API_TOKEN of the MCP server.')
  }
  // The dev server adds the token, so it never reaches the browser.
  const proxyTo = (target: string) => ({ target, changeOrigin: true, headers: { authorization: `Bearer ${token}` } })
  const agent = proxyTo(env.BARBOT_AGENT_URL ?? 'http://127.0.0.1:3718')
  const mcpServer = proxyTo(env.BARBOT_API_URL ?? 'http://127.0.0.1:3717')
  return {
    plugins: [react()],
    // The first match is used, so /api must be last.
    server: { proxy: { '/api/chat': agent, '/api/usage': agent, '/api/models': agent, '/api': mcpServer } },
  }
})
