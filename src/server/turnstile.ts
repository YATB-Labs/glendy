import { env } from 'cloudflare:workers'

/** Whether Cloudflare accepts a Turnstile token. Tokens are single use. */
export async function turnstilePassed(token: string, ip: string | null) {
  const body = new FormData()
  body.append('secret', env.TURNSTILE_SECRET_KEY)
  body.append('response', token)
  if (ip) body.append('remoteip', ip)
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body })
  if (!res.ok) return false
  return ((await res.json()) as { success?: boolean }).success === true
}
