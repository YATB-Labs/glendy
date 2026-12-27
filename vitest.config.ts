import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { blogMdx } from './mdx.config.ts'

export default defineConfig({
  plugins: [blogMdx()],
  resolve: {
    tsconfigPaths: true,
    alias: { 'cloudflare:workers': fileURLToPath(new URL('./src/server/test-workers-env.ts', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // Empty, because Workers Builds runs the tests with one deployment's build variables set.
    env: {
      VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: '',
      VITE_PUBLIC_POSTHOG_HOST: '',
      VITE_PUBLIC_SITE_URL: '',
      VITE_PUBLIC_COMPANY: '',
      VITE_PUBLIC_CONTACT_EMAIL: '',
      VITE_PUBLIC_SUPPORT_EMAIL: '',
      VITE_PUBLIC_SUPPORT_BOOKING_URL: '',
      VITE_PUBLIC_SIGN_UP_ENABLED: '',
      VITE_PUBLIC_OPEN_METRICS_SINCE: '',
    },
  },
})
