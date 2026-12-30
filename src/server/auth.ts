import { env, waitUntil } from 'cloudflare:workers'
import { betterAuth } from 'better-auth'
import { isAPIError } from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { captcha, emailOTP } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '#/lib/password'
import { db } from './db/client'
import { account, session, user, verification } from './db/schema'
import { sendOtpEmail } from './email'
import { captureServerException, captureUserEvent } from './posthog'

export const googleEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)

/** Better Auth's log, whose errors also go to Error Tracking, except a refusal (an APIError below 500) and a stale OAuth callback. */
function logAuth(level: 'debug' | 'info' | 'warn' | 'error', message: string, ...args: unknown[]) {
  // Some callers nest the error one level down, such as the captcha plugin's { endpoint, message: error }.
  const nested = args.flatMap((arg) => (arg && typeof arg === 'object' && !(arg instanceof Error) ? Object.values(arg) : [arg]))
  const error = [message, ...nested].find((arg: unknown) => arg instanceof Error)
  if (isAPIError(error) && error.statusCode < 500) return
  console[level](`[Better Auth]: ${message}`, ...args)
  // Anyone can open the callback with an old or made-up state.
  const stale = ['state_mismatch', 'state_security_mismatch', 'state_not_found', 'state_invalid'].includes(String((error as { code?: unknown } | undefined)?.code))
  if (level === 'error' && !stale) captureServerException(error, 'worker', { route: 'auth' })
}

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: 'sqlite', schema: { user, session, account, verification } }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
  },
  // Accounts are only created by proving the email with a sign-in code (or Google); a password is
  // attached afterwards via setPassword. Creating an unverified password account first would let an
  // attacker pre-register someone else's email and keep their password after the owner verifies.
  // Resetting and changing a password go through src/server/password.ts, which has the limits and ends the sessions.
  // Unlinking would delete a password without asking for it.
  disabledPaths: [
    '/sign-up/email',
    '/send-verification-email',
    '/email-otp/verify-email',
    '/email-otp/request-password-reset',
    '/forget-password/email-otp',
    '/email-otp/reset-password',
    '/request-password-reset',
    '/reset-password',
    '/change-password',
    '/verify-password',
    '/unlink-account',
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
        after: async (created, ctx) => captureUserEvent(created.id, { event: 'signed_up', properties: { method: ctx?.path?.startsWith('/callback') ? 'google' : 'email' } }),
      },
    },
  },
  session: {
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  // Abuse limits come from the Workers Rate Limiting binding in the /api/auth route instead.
  // Better Auth's own limiter keeps counters in isolate memory, which does not hold on Workers.
  rateLimit: { enabled: false },
  // Better Auth answers a crash with a 500 itself, so nothing outside it sees the error. It hands the ones it caught to
  // its logger, a failed code email included, and the rest to onAPIError.
  logger: { log: logAuth },
  onAPIError: { onError: (error) => logAuth('error', 'Request failed', error) },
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
