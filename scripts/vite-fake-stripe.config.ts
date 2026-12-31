// The app's dev server with Stripe's API on FAKE_STRIPE_URL, for verify:allowance-resets and verify:team. The app itself has no setting for it.
import { defineConfig, mergeConfig } from 'vite'
import app from '../vite.config.ts'

export default defineConfig(async (env) =>
  mergeConfig(await app(env), {
    plugins: [
      {
        name: 'fake-stripe',
        enforce: 'pre',
        transform: (code: string, id: string) => (id.endsWith('/src/server/billing/stripe.ts') ? code.replace('https://api.stripe.com', process.env.FAKE_STRIPE_URL!) : undefined),
      },
    ],
  }),
)
