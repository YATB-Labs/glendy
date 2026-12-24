import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blogi',
  pageTitle: `Blogi | ${siteConfig.name}`,
  description: `${siteConfig.name}n oppaita sisällöntuottajille: näin muutat videot karuselleiksi ja kasvat Instagramissa ja TikTokissa.`,
  siteName: `${siteConfig.name}n blogi`,
  category: 'Kategoria',
  search: 'Hae kirjoituksia',
  searchPlaceholder: 'Haku',
  empty: 'Ei vielä kirjoituksia',
  noMatches: 'Haulla ei löytynyt kirjoituksia. Tyhjennä suodattimet, niin näet kaikki kirjoitukset.',
  minRead: '{minutes} min lukuaika',
  ctaHeadline: 'Julkaise enemmän. Kasva nopeammin. Tee vähemmän töitä.',
  breadcrumb: 'Murupolku',
  breadcrumbBlog: 'blogi',
  contents: 'Sisällysluettelo',
  onThisPage: 'Tällä sivulla',
  published: 'Julkaistu {date}',
  updated: 'Päivitetty {date}',
  tldr: 'Lyhyesti',
  faq: 'Usein kysyttyä',
  related: 'Aiheeseen liittyvää',
  ratio: 'Kuvasuhde',
  ratioLandscape: 'Vaaka',
  ratioSquare: 'Neliö',
  ratioPortrait: 'Pysty',
  ratioTallest: 'Korkein',
} as const satisfies Translation<typeof en>
