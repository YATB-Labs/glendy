import { env, waitUntil } from 'cloudflare:workers'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { captcha, emailOTP } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { db } from './db/client'
import { account, session, user, verification } from './db/schema'
import { sendOtpEmail } from './email'
import { captureFunnelEvent } from './posthog'

export const googleEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)

export const MIN_PASSWORD_LENGTH = 10

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: 'sqlite', schema: { user, session, account, verification } }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
  },
  // Accounts are only created by proving the email with a sign-in code (or Google); a password is
  // attached afterwards via setPassword. Creating an unverified password account first would let an
  // attacker pre-register someone else's email and keep their password after the owner verifies.
  // The reset and resend endpoints are disabled because nothing in the UI uses them yet.
  disabledPaths: [
    '/sign-up/email',
    '/send-verification-email',
    '/email-otp/verify-email',
    '/email-otp/request-password-reset',
    '/forget-password/email-otp',
    '/email-otp/reset-password',
    '/request-password-reset',
    '/reset-password',
  ],
  socialProviders: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? {
        google: {
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
          disableImplicitSignUp: !FEATURE_FLAGS.signUp,
        },
      }
    : {},
  // Defense in depth: while sign-ups are closed in production, block new user creation across every auth path.
  databaseHooks: {
    user: {
      create: {
        before: async () => (FEATURE_FLAGS.signUp ? undefined : false),
        // Every sign-up ends here, by email code or Google's callback.
        after: async (created, ctx) => captureFunnelEvent(created.id, { event: 'signed_up', properties: { method: ctx?.path?.startsWith('/callback') ? 'google' : 'email' } }),
      },
    },
  },
  session: {
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  // Abuse limits come from the Workers Rate Limiting binding in the /api/auth route instead.
  // Better Auth's own limiter keeps counters in isolate memory, which does not hold on Workers.
  rateLimit: { enabled: false },
  advanced: {
    backgroundTasks: { handler: waitUntil },
    ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
  },
  plugins: [
    emailOTP({
      disableSignUp: !FEATURE_FLAGS.signUp,
      storeOTP: 'hashed',
      sendVerificationOTP: ({ email, otp, type }) => sendOtpEmail(email, otp, type),
    }),
    captcha({
      provider: 'cloudflare-turnstile',
      secretKey: env.TURNSTILE_SECRET_KEY,
      endpoints: ['/sign-in/email', '/email-otp/send-verification-otp'],
    }),
    tanstackStartCookies(),
  ],
})
