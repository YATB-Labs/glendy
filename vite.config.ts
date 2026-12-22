import { cloudflare } from '@cloudflare/vite-plugin'
import posthog from '@posthog/rollup-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { blogMdx } from './mdx.config.ts'

// Secrets the Worker reads only when they are set, so they stay out of wrangler.jsonc's secrets.required (a required
// secret the deployed Worker lacks fails the deploy). Declared for `vite dev` alone: with secrets.required set, wrangler
// passes only declared names from .dev.vars to the local Worker.
const OPTIONAL_SECRETS = ['META_WEBHOOK_VERIFY_TOKEN', 'SLACK_BOT_TOKEN', 'SLACK_ALERTS_CHANNEL_ID', 'STRIPE_CALL_PLAN_PRICE_ID']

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
  // The dev tunnel (YATB's dev.glendy.ai, docs/infra/cloudflare-account-migration.md) forwards its own Host header.
  server: { allowedHosts: ['dev.glendy.ai'] },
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
      // in wrangler.jsonc, so self-hosted/local runs stay unmetered. Legacy flags can also be toggled locally.
      config: () => {
        if (command !== 'serve') return undefined
        const vars: Record<string, string> = {}
        for (const name of ['BILLING_ENABLED', 'AI_WALLET_ENABLED', 'BYOM_ENABLED', 'GLENDY_AGENT_ENABLED'] as const) {
          if (process.env[name]) vars[name] = process.env[name]
        }
        return {
          secrets: { required: OPTIONAL_SECRETS },
          ...(Object.keys(vars).length ? { vars } : {}),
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
