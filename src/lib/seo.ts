import type { I18n, PlainKey } from '#/i18n/translate'
import { siteConfig } from '#/lib/site'

const { url } = siteConfig
const organization = { '@id': `${url}/#organization` }

/** The landing page's questions, each with its answer. */
export const FAQ = [
  ['landing.faq1Q', 'landing.faq1A'],
  ['landing.faq2Q', 'landing.faq2A'],
  ['landing.faq3Q', 'landing.faq3A'],
  ['landing.faq4Q', 'landing.faq4A'],
  ['landing.faq5Q', 'landing.faq5A'],
  ['landing.faq6Q', 'landing.faq6A'],
  ['landing.faq7Q', 'landing.faq7Answer'],
  ['landing.faq8Q', 'landing.faq8Answer'],
  ['landing.faq9Q', 'landing.faq9A'],
  ['landing.faq10Q', 'landing.faq10A'],
  ['landing.faq11Q', 'landing.faq11A'],
  ['landing.faq12Q', 'landing.faq12A'],
  ['landing.faq13Q', 'landing.faq13A'],
  ['landing.faq14Q', 'landing.faq14A'],
  ['landing.faq15Q', 'landing.faq15A'],
  ['landing.faq16Q', 'landing.faq16A'],
  ['landing.faq17Q', 'landing.faq17A'],
] as const satisfies readonly (readonly [PlainKey, PlainKey])[]

/** Structured data for the homepage: who runs the site, the site, and the app. */
export const homeJsonLd = ({ t, lang }: I18n) => ({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Organization', ...organization, name: siteConfig.name, legalName: siteConfig.company, url: `${url}/`, logo: `${url}/android-chrome-512x512.png`, email: siteConfig.contactEmail },
    { '@type': 'WebSite', '@id': `${url}/#website`, name: siteConfig.name, url: `${url}/`, description: t('landing.pageDescription'), inLanguage: lang, publisher: organization },
    { '@type': 'SoftwareApplication', '@id': `${url}/#app`, name: siteConfig.name, url: `${url}/`, description: t('landing.pageDescription'), applicationCategory: 'DesignApplication', operatingSystem: 'Web', publisher: organization },
    { '@type': 'FAQPage', '@id': `${url}/#faq`, mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: t(q), acceptedAnswer: { '@type': 'Answer', text: t(a) } })) },
  ],
})
