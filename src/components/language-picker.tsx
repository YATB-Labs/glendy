import { useState } from 'react'
import { LOCALES, LOCALE_CODES } from '#/i18n/config'
import { useI18n } from '#/i18n/react'
import { isLocale } from '#/i18n/resolve'
import { setLocale } from '#/server/locale'
import { FormError, Picker } from './ui'

const OPTIONS = LOCALE_CODES.map((code) => ({ value: code, label: LOCALES[code].label }))

/** Picks the app's language, over the browser's. The page reloads, so the server renders all of it in the new one. */
export function LanguagePicker() {
  const { locale, t } = useI18n()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  async function pick(value: string) {
    if (!isLocale(value) || value === locale) return
    setPending(true)
    setFailed(false)
    try {
      await setLocale({ data: value })
      window.location.reload()
    } catch {
      setFailed(true)
      setPending(false)
    }
  }

  return (
    <div className="space-y-2">
      <Picker label={t('common.language')} hideLabel compact value={locale} options={OPTIONS} onChange={pick} disabled={pending} />
      <FormError message={failed ? t('common.languageFailed') : null} />
    </div>
  )
}
