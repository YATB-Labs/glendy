import { landingCopy, siteConfig } from '#/lib/site'

const { url } = siteConfig
const organization = { '@id': `${url}/#organization` }

/** Structured data for the homepage: who runs the site, the site, and the app. */
export const homeJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Organization', ...organization, name: siteConfig.name, legalName: siteConfig.company, url: `${url}/`, logo: `${url}/android-chrome-512x512.png`, email: siteConfig.contactEmail },
    { '@type': 'WebSite', '@id': `${url}/#website`, name: siteConfig.name, url: `${url}/`, description: siteConfig.description, inLanguage: 'en', publisher: organization },
    { '@type': 'SoftwareApplication', '@id': `${url}/#app`, name: siteConfig.name, url: `${url}/`, description: siteConfig.description, applicationCategory: 'DesignApplication', operatingSystem: 'Web', publisher: organization },
    { '@type': 'FAQPage', '@id': `${url}/#faq`, mainEntity: landingCopy.faq.items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
  ],
}
