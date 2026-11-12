import { createAuthClient } from 'better-auth/react'
import { emailOTPClient } from 'better-auth/client/plugins'

export const authClient = createAuthClient({
  plugins: [emailOTPClient()],
})

export function authErrorMessage(error: { message?: string; status?: number } | null | undefined): string {
  if (!error) return 'Something went wrong. Try again.'
  if (error.status === 429) return 'Too many attempts. Wait a minute and try again.'
  return error.message || 'Something went wrong. Try again.'
}
