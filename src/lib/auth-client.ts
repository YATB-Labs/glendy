import { createAuthClient } from 'better-auth/react'
import { emailOTPClient } from 'better-auth/client/plugins'
import type { I18n, PlainKey } from '#/i18n/translate'

export const authClient = createAuthClient({
  plugins: [emailOTPClient()],
})

// Better Auth sends English sentences, so the codes these forms can get map to our words, and the rest to the generic ones.
const AUTH_ERRORS: Record<string, PlainKey> = {
  INVALID_EMAIL_OR_PASSWORD: 'auth.errorCredentials',
  INVALID_EMAIL: 'auth.errorInvalidEmail',
  EMAIL_NOT_VERIFIED: 'auth.errorEmailNotVerified',
  INVALID_OTP: 'auth.errorInvalidOtp',
  OTP_EXPIRED: 'auth.errorOtpExpired',
  TOO_MANY_ATTEMPTS: 'auth.errorTooManyAttempts',
  VERIFICATION_FAILED: 'auth.errorCaptchaFailed',
  MISSING_RESPONSE: 'auth.errorCaptchaMissing',
  UNKNOWN_ERROR: 'auth.errorCaptchaUnknown',
  FAILED_TO_CREATE_USER: 'auth.errorCreateUser',
  FAILED_TO_CREATE_SESSION: 'auth.errorCreateSession',
  PROVIDER_NOT_FOUND: 'auth.errorProviderNotFound',
}

export function authErrorMessage(t: I18n['t'], error: { code?: string; status?: number } | null | undefined): string {
  if (error?.status === 429) return t('auth.errorRateLimited')
  return t(AUTH_ERRORS[error?.code ?? ''] ?? 'common.somethingWrong')
}
