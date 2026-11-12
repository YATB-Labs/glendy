import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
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

export const Route = createFileRoute('/api/auth/$')({
  server: {
    handlers: {
      GET: ({ request }) => auth.handler(request),
      POST: async ({ request }) => (await limited(request)) ?? auth.handler(request),
    },
  },
})
