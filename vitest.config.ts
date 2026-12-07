import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: { 'cloudflare:workers': fileURLToPath(new URL('./src/server/test-workers-env.ts', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    env: { VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: '', VITE_PUBLIC_POSTHOG_HOST: '' },
  },
})
