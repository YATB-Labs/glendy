import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Secrets the Worker reads only when they are set, so they stay out of wrangler.jsonc's secrets.required (a required
// secret the deployed Worker lacks fails the deploy). Declared for `vite dev` alone: with secrets.required set, wrangler
// passes only declared names from .dev.vars to the local Worker.
const OPTIONAL_SECRETS = ['META_WEBHOOK_VERIFY_TOKEN']

export default defineConfig(({ command }) => ({
  resolve: { tsconfigPaths: true },
  // The dev tunnel (YATB's dev.glendy.ai, docs/infra/cloudflare-account-migration.md) forwards its own Host header.
  server: { allowedHosts: ['dev.glendy.ai'] },
  plugins: [
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      // Cloud Agent start sets GLENDY_LOCAL_BINDINGS=1 so vite starts without Wrangler OAuth.
      // Workers AI and Vectorize have no local simulation; those features stay off until
      // CLOUDFLARE_API_TOKEN is set and this flag is unset.
      remoteBindings: process.env.GLENDY_LOCAL_BINDINGS !== '1',
      // verify:flow runs on its own copy of a migrated, seeded state (scripts/verify-state.ts).
      persistState: process.env.VERIFY_STATE ? { path: process.env.VERIFY_STATE } : true,
      // The plugin appends this to wrangler.jsonc's list (its merge concatenates arrays).
      // `BILLING_ENABLED=true npm run dev` turns billing on for a local run (verify:billing does); off by default, as
      // in wrangler.jsonc, so a local carousel needs no purchase.
      config: () =>
        command === 'serve' ? { secrets: { required: OPTIONAL_SECRETS }, ...(process.env.BILLING_ENABLED && { vars: { BILLING_ENABLED: process.env.BILLING_ENABLED } }) } : undefined,
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
}))
