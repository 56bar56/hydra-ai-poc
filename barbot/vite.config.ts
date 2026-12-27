import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import { mockApiPlugin } from './mock/vitePlugin.ts'

export default defineConfig(({ mode }) => {
  const apiUrl = loadEnv(mode, process.cwd(), 'BARBOT_').BARBOT_API_URL
  return {
    plugins: apiUrl ? [react()] : [react(), mockApiPlugin()],
    server: apiUrl ? { proxy: { '/api': { target: apiUrl, changeOrigin: true } } } : {},
  }
})
