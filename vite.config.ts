import { cloudflare } from '@cloudflare/vite-plugin'
import posthog from '@posthog/rollup-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { defineConfig } from 'vite'
import { blogMdx } from './mdx.config.ts'
import { applyDeployEnv, deployEnv } from './scripts/deploy-config.ts'
import { OPTIONAL_SECRETS } from './scripts/optional-secrets.ts'

// A dev tunnel forwards its own Host header, which Vite refuses unless allowed. Sign-in needs BETTER_AUTH_URL to be the
// tunnel's origin, so that names it.
const devVars = existsSync('.dev.vars') ? parseEnv(readFileSync('.dev.vars', 'utf8')) : {}
const authHost = URL.parse(devVars.BETTER_AUTH_URL ?? '')?.hostname

// Uploads one environment's source maps to PostHog Error Tracking during `vite build` (README.md, "PostHog"). hog, the CLI
// the plugin runs, reads HOG_PERSONAL_API_KEY itself. A failed upload doesn't fail the build, but a browser map the plugin can't delete does.
const uploadSourceMaps = (environment: 'client' | 'ssr', deleteAfterUpload: boolean) => ({
  ...posthog({ projectId: process.env.HOG_PROJECT_ID, sourcemaps: { releaseName: 'glendy', releaseVersion: process.env.WORKERS_CI_COMMIT_SHA, deleteAfterUpload, failOnError: false } }),
  applyToEnvironment: ({ name }: { name: string }) => name === environment,
})

function sourceMapUploads(command: string) {
  if (command !== 'build') return []
  if (!process.env.HOG_PERSONAL_API_KEY || !process.env.HOG_PROJECT_ID) {
    console.warn('Source maps are not uploaded to PostHog: set HOG_PERSONAL_API_KEY and HOG_PROJECT_ID.')
    return []
  }
  // dist/client is public, so its maps are deleted. dist/server isn't, and `wrangler deploy` sends its maps to Cloudflare.
  return [uploadSourceMaps('client', true), uploadSourceMaps('ssr', false)]
}

export default defineConfig(({ command }) => ({
  resolve: { tsconfigPaths: true },
  server: { allowedHosts: authHost ? [authHost] : [] },
  plugins: [
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      // Cloud Agent start unsets GLENDY_LOCAL_BINDINGS when CLOUDFLARE_API_TOKEN is set so
      // Workers AI and Vectorize use remote bindings. Without the token, start sets
      // GLENDY_LOCAL_BINDINGS=1 (no Wrangler OAuth; those features stay off). verify:flow
      // always sets the flag so it never spends on Whisper.
      remoteBindings: process.env.GLENDY_LOCAL_BINDINGS !== '1',
      // verify:flow runs on its own copy of a migrated, seeded state (scripts/verify-state.ts).
      persistState: process.env.VERIFY_STATE ? { path: process.env.VERIFY_STATE } : true,
      // The plugin appends this to wrangler.jsonc's list (its merge concatenates arrays).
      // `BILLING_ENABLED=true npm run dev` turns billing on for a local run (verify:billing does); off by default, as
      // in wrangler.jsonc, so self-hosted/local runs stay unmetered.
      config: (worker) => {
        if (command !== 'serve') return applyDeployEnv(worker, deployEnv())
        const vars: Record<string, string> = {}
        const { CLOUDFLARE_ACCOUNT_ID } = deployEnv()
        if (CLOUDFLARE_ACCOUNT_ID) vars.AI_GATEWAY_ACCOUNT_ID = CLOUDFLARE_ACCOUNT_ID
        if (process.env.BILLING_ENABLED) vars.BILLING_ENABLED = process.env.BILLING_ENABLED
        return {
          secrets: { required: OPTIONAL_SECRETS },
          ...(Object.keys(vars).length ? { vars } : {}),
          // Changelog (and other) verify on hosts without Docker: skip the media ffmpeg image.
          ...(process.env.GLENDY_DISABLE_CONTAINERS === '1' ? { dev: { enable_containers: false } } : {}),
        }
      },
    }),
    tailwindcss(),
    // Blog posts: Markdown that can import React components.
    blogMdx(),
    tanstackStart(),
    viteReact({ include: /\.(mdx|[jt]sx?)$/ }),
    sourceMapUploads(command),
  ],
}))
