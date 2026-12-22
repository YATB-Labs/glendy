import { Link } from '@tanstack/react-router'
import { useI18n } from '#/i18n/react'
import { siteConfig } from '#/lib/site'
import { LanguagePicker } from './language-picker'

/** The public pages' footer. */
export function SiteFooter() {
  const { t } = useI18n()
  return (
    <footer className="border-t border-zinc-200">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-zinc-500">
        <span>
          © {new Date().getFullYear()} {siteConfig.name}
        </span>
        <div className="flex flex-wrap items-center gap-4">
          <nav className="flex gap-4">
            <Link to="/privacy" className="hover:text-zinc-900">
              {t('common.privacy')}
            </Link>
            <Link to="/terms" className="hover:text-zinc-900">
              {t('common.terms')}
            </Link>
          </nav>
          <LanguagePicker />
        </div>
      </div>
    </footer>
  )
}
