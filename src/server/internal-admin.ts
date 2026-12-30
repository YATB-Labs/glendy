import { env } from 'cloudflare:workers'

/** Emails in the optional secret INTERNAL_ADMIN_EMAILS, comma-separated. Empty or unset: nobody. */
export function isInternalAdminEmail(email: string | null | undefined) {
  if (!email) return false
  const allowed = (env.INTERNAL_ADMIN_EMAILS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
  return allowed.includes(email.trim().toLowerCase())
}
