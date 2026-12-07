import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { auth } from '#/server/auth'

const OTP_SEND_PATHS = new Set(['/api/auth/email-otp/send-verification-otp'])

async function limited(request: Request): Promise<Response | null> {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  const { pathname } = new URL(request.url)
  const limiter = OTP_SEND_PATHS.has(pathname) ? env.OTP_LIMITER : env.AUTH_LIMITER
  const { success } = await limiter.limit({ key: `${ip}:${pathname}` })
  if (success) return null
  return Response.json(
    { code: 'RATE_LIMITED', message: 'Too many attempts. Wait a minute and try again.' },
    { status: 429 },
  )
}

// While sign-in is closed, people already signed in can still read their session and sign out; every endpoint that
// signs someone in or creates an account (codes, passwords, Google and its callback) is gone.
const OPEN_WHILE_CLOSED = new Set(['/api/auth/get-session', '/api/auth/sign-out'])
const closed = (request: Request) => !FEATURE_FLAGS.signIn && !OPEN_WHILE_CLOSED.has(new URL(request.url).pathname)

export const Route = createFileRoute('/api/auth/$')({
  server: {
    handlers: {
      GET: ({ request }) => (closed(request) ? new Response(null, { status: 404 }) : auth.handler(request)),
      POST: async ({ request }) =>
        closed(request) ? new Response(null, { status: 404 }) : ((await limited(request)) ?? auth.handler(request)),
    },
  },
})
