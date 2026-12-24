import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Vodiči za kreatore o pretvaranju videozapisa u karusele i rastu na Instagramu i TikToku. Donosi ih ${siteConfig.name}.`,
  siteName: `Blog aplikacije ${siteConfig.name}`,
  category: 'Kategorija',
  search: 'Pretraži članke',
  searchPlaceholder: 'Pretraži',
  empty: 'Još nema članaka',
  noMatches: 'Nijedan članak ne odgovara pretraživanju. Očisti filtre da vidiš sve članke.',
  minRead: '{minutes} min čitanja',
  ctaHeadline: 'Objavljuj više. Rasti brže. Radi manje.',
  breadcrumb: 'Navigacijski put',
  breadcrumbBlog: 'blog',
  contents: 'Sadržaj',
  onThisPage: 'Na ovoj stranici',
  published: 'Objavljeno {date}',
  updated: 'Ažurirano {date}',
  tldr: 'Ukratko',
  faq: 'Česta pitanja',
  related: 'Povezani članci',
  ratio: 'Omjer stranica',
  ratioLandscape: 'Pejzaž',
  ratioSquare: 'Kvadrat',
  ratioPortrait: 'Portret',
  ratioTallest: 'Najviši format',
} as const satisfies Translation<typeof en>
