import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Needs a running Ollama with the bge-m3 model, so it is not part of "pnpm test".
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.ollama.ts'],
    env: { NEST_LOG_LEVEL: 'error' },
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
