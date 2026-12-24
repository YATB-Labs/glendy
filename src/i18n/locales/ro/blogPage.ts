import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Ghiduri pentru creatori, de la ${siteConfig.name}: cum transformi videoclipurile în carusele și cum crești pe Instagram și TikTok.`,
  siteName: `Blogul ${siteConfig.name}`,
  category: 'Categorie',
  search: 'Caută articole',
  searchPlaceholder: 'Caută',
  empty: 'Încă nu există articole',
  noMatches: 'Niciun articol nu se potrivește căutării. Șterge filtrele ca să vezi toate articolele.',
  minRead: '{minutes} min de citit',
  ctaHeadline: 'Postează mai mult. Crește mai repede. Muncește mai puțin.',
  breadcrumb: 'Cale de navigare',
  breadcrumbBlog: 'blog',
  contents: 'Cuprins',
  onThisPage: 'Pe această pagină',
  published: 'Publicat pe {date}',
  updated: 'Actualizat pe {date}',
  tldr: 'Pe scurt',
  faq: 'Întrebări frecvente',
  related: 'Articole similare',
  ratio: 'Raport de aspect',
  ratioLandscape: 'Peisaj',
  ratioSquare: 'Pătrat',
  ratioPortrait: 'Portret',
  ratioTallest: 'Cel mai înalt',
} as const satisfies Translation<typeof en>
