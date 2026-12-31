import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Noutăți | ${siteConfig.name}`,
  heading: `ce e nou în ${siteConfig.name}`,
  description: 'Fiecare lansare, cu un videoclip scurt și o prezentare completă de la Thomas.',
  feedTitle: `Noutăți ${siteConfig.name}`,
  crumb: '/ noutăți',
  subscribe: 'Abonează-te',
  filter: 'Filtrează după categorie',
  empty: 'Încă nu există lansări.',
  draft: 'Schiță',
  categories: 'Categorii',
  shippedIn: 'Lansat în {prs}',
  videoFormat: 'Format video',
  videoLong: 'Format lung · YouTube',
  videoShort: 'Format scurt · 9:16',
  whatsNew: 'Ce e nou',
  unread: 'Necitite',
  latest: `Cele mai recente lansări din ${siteConfig.name}`,
  seeAll: 'Vezi toate noutățile',
} as const satisfies Translation<typeof en>
