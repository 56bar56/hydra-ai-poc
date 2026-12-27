import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import { mockApiPlugin } from './mock/vitePlugin.ts'

export default defineConfig(({ mode }) => {
  const { BARBOT_API_URL: apiUrl, BARBOT_API_TOKEN: token } = loadEnv(mode, process.cwd(), 'BARBOT_')
  // The dev server adds the token, so it never reaches the browser.
  const headers = token ? { authorization: `Bearer ${token}` } : undefined
  return {
    plugins: apiUrl ? [react()] : [react(), mockApiPlugin()],
    server: apiUrl ? { proxy: { '/api': { target: apiUrl, changeOrigin: true, headers } } } : {},
  }
})
