import { useState } from 'react'
import { LOCALES, LOCALE_CODES } from '#/i18n/config'
import { useI18n } from '#/i18n/react'
import { isLocale } from '#/i18n/resolve'
import { localizePath, readLocalizedPath } from '#/i18n/urls'
import { setLocale } from '#/server/locale'
import { FormError, Picker } from './ui'

const OPTIONS = LOCALE_CODES.map((code) => ({ value: code, label: LOCALES[code].label }))

/** Sets the app's language, over the browser's. The page reloads, so the server renders all of it in the new one. A blog or changelog page opens at that language's URL. */
export function useSetLanguage() {
  const { lang } = useI18n()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  async function pick(value: string) {
    if (!isLocale(value) || value === lang || pending) return
    setPending(true)
    setFailed(false)
    try {
      await setLocale({ data: value })
      const { pathname, search, hash } = window.location
      const found = readLocalizedPath(pathname)
      if (found) window.location.assign(localizePath(found.page, value) + search + hash)
      else window.location.reload()
    } catch {
      setFailed(true)
      setPending(false)
    }
  }

  return { pick, pending, failed }
}

export function LanguagePicker() {
  const { lang, t } = useI18n()
  const { pick, pending, failed } = useSetLanguage()
  return (
    <div className="space-y-2">
      <Picker label={t('common.language')} hideLabel compact value={lang} options={OPTIONS} onChange={pick} disabled={pending} />
      <FormError message={failed ? t('common.languageFailed') : null} />
    </div>
  )
}
