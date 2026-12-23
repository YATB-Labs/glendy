// Absent (404) while the deployment names no support address (siteConfig.support).
import { createFileRoute, notFound } from '@tanstack/react-router'
import { GlendyMark } from '#/components/glendy-mark'
import { buttonClass, CARD } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/_app/support')({
  loader: () => {
    if (!siteConfig.support) throw notFound()
    return siteConfig.support
  },
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navSupport') }] }),
  component: SupportPage,
})

function SupportPage() {
  const { email, bookingUrl } = Route.useLoaderData()
  const { t, rich } = useI18n()

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('common.navSupport')}</h1>
      <section className={`mt-6 flex flex-col items-center px-5 py-10 text-center ${CARD}`}>
        <GlendyMark size={72} mood="happy" />
        <p className="mt-5 text-lg font-semibold text-balance wrap-anywhere">
          {rich('support.email', {
            email,
            link: (words) => (
              <a href={`mailto:${email}`} className="text-brand-700 underline underline-offset-4 hover:text-brand-600">
                {words}
              </a>
            ),
          })}
        </p>
        <p className="mt-2 text-pretty text-zinc-600">{t('support.founder')}</p>
        <a href={bookingUrl} target="_blank" rel="noopener noreferrer" className={`mt-6 ${buttonClass()}`}>
          {t('support.bookCall')}
        </a>
      </section>
    </main>
  )
}
