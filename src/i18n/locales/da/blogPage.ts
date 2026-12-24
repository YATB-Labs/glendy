import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Guider til creators om at lave videoer om til karruseller og vokse på Instagram og TikTok, fra ${siteConfig.name}.`,
  siteName: `${siteConfig.name}-bloggen`,
  category: 'Kategori',
  search: 'Søg i indlæg',
  searchPlaceholder: 'Søg',
  empty: 'Ingen indlæg endnu',
  noMatches: 'Ingen indlæg matcher din søgning. Ryd filtrene for at se alle indlæg.',
  minRead: '{minutes} min. læsning',
  ctaHeadline: 'Slå mere op. Voks hurtigere. Arbejd mindre.',
  breadcrumb: 'Brødkrummesti',
  breadcrumbBlog: 'blog',
  contents: 'Indholdsfortegnelse',
  onThisPage: 'På denne side',
  published: 'Udgivet {date}',
  updated: 'Opdateret {date}',
  tldr: 'Kort fortalt',
  faq: 'Ofte stillede spørgsmål',
  related: 'Relaterede indlæg',
  ratio: 'Sideforhold',
  ratioLandscape: 'Liggende',
  ratioSquare: 'Kvadratisk',
  ratioPortrait: 'Stående',
  ratioTallest: 'Højeste format',
} as const satisfies Translation<typeof en>
