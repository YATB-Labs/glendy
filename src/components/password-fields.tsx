import { useI18n } from '#/i18n/react'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '#/lib/password'
import { Field } from './ui'

const RULES = { type: 'password', autoComplete: 'new-password', minLength: MIN_PASSWORD_LENGTH, maxLength: MAX_PASSWORD_LENGTH, required: true } as const

/** A new password, typed twice. Read it with `newPasswordFrom`. */
export function NewPasswordFields() {
  const { t } = useI18n()
  return (
    <>
      <Field label={t('auth.newPassword')} name="newPassword" placeholder={t('auth.passwordHint', { count: MIN_PASSWORD_LENGTH })} {...RULES} />
      <Field label={t('auth.confirmPassword')} name="confirmPassword" {...RULES} />
    </>
  )
}

/** The new password, or null when the two differ. */
export function newPasswordFrom(form: FormData) {
  const password = String(form.get('newPassword'))
  return password === form.get('confirmPassword') ? password : null
}
